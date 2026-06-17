import { NextResponse } from "next/server"
import { ref, deleteObject } from "firebase/storage"
import { storage } from "@/lib/firebase"
import OpenAI from "openai"

// Whisper-supported MIME types and their canonical extensions
const WHISPER_MIME_MAP: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/flac": "flac",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/ogg": "ogg",
}

const WHISPER_MAX_BYTES = 25 * 1024 * 1024 // 25 MB

export async function POST(request: Request) {
  try {
    const formData = await request.formData()
    const file = formData.get("file") as File | null
    const mediaType = formData.get("mediaType") as string | null
    const storagePath = formData.get("storagePath") as string | null

    if (!file || !mediaType) {
      return NextResponse.json({ error: "File and media type are required" }, { status: 400 })
    }

    // Skip moderation and pass through if no API key configured
    const openaiApiKey = process.env.OPENAI_API_KEY
    if (!openaiApiKey) {
      return NextResponse.json({ flagged: false, message: "Moderation skipped - API key not configured" })
    }

    // Skip moderation for files over 25 MB (Whisper limit) — pass through safely
    if (file.size > WHISPER_MAX_BYTES) {
      return NextResponse.json({ flagged: false, message: "File too large for transcription - accepted without moderation" })
    }

    // Determine MIME type — iOS voice memos arrive with empty type, infer from filename
    let mimeType = file.type
    if (!mimeType || mimeType === "application/octet-stream") {
      const ext = file.name.split(".").pop()?.toLowerCase() || ""
      const extToMime: Record<string, string> = {
        m4a: "audio/m4a", mp3: "audio/mpeg", wav: "audio/wav",
        ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
        flac: "audio/flac", mp4: "video/mp4", mov: "video/quicktime",
      }
      mimeType = extToMime[ext] || "audio/mp4"
    }

    // If the MIME type isn't one Whisper supports, pass through safely
    const whisperExt = WHISPER_MIME_MAP[mimeType]
    if (!whisperExt) {
      return NextResponse.json({ flagged: false, message: "Unsupported format - accepted without moderation" })
    }

    const openai = new OpenAI({ apiKey: openaiApiKey })

    try {
      // Reconstruct the File with the correct MIME type so the OpenAI SDK sends
      // the right Content-Type in the multipart boundary (critical for iOS files)
      const fixedFile = new File([await file.arrayBuffer()], `upload.${whisperExt}`, { type: mimeType })

      const transcription = await openai.audio.transcriptions.create({
        file: fixedFile,
        model: "whisper-1",
        language: "en",
      })

      const transcript = (transcription.text || "").trim()

      // No spoken content — nothing to moderate
      if (!transcript) {
        return NextResponse.json({ flagged: false, message: "Media is safe", transcript: "" })
      }

      // Moderate the transcribed text
      const moderation = await openai.moderations.create({
        model: "omni-moderation-latest",
        input: [{ type: "text", text: transcript }],
      })

      const result = moderation.results[0]
      let isFlagged = result.flagged
      if (!isFlagged && result.category_scores) {
        for (const score of Object.values(result.category_scores)) {
          if (typeof score === "number" && score > 0.7) {
            isFlagged = true
            break
          }
        }
      }

      // Delete the already-uploaded file from Storage if flagged
      if (isFlagged && storagePath) {
        try {
          await deleteObject(ref(storage, storagePath))
        } catch (deleteError) {
          console.error("[v0] Error deleting unsafe media:", deleteError)
        }
      }

      return NextResponse.json({
        flagged: isFlagged,
        message: isFlagged
          ? `This ${mediaType} contains unsafe content and cannot be uploaded.`
          : "Media is safe",
        transcript,
      })
    } catch (whisperError: any) {
      // Whisper failed (unsupported codec, corrupt file, etc.) — log but do NOT block the upload
      console.error("[v0] Whisper transcription error:", whisperError?.message || whisperError)
      return NextResponse.json({ flagged: false, message: "Transcription unavailable - accepted without moderation" })
    }
  } catch (error) {
    console.error("[v0] Media moderation error:", error)
    // Safe-fail: never block a legitimate upload due to a server error
    return NextResponse.json({ flagged: false, message: "Moderation error - accepted without moderation" })
  }
}
