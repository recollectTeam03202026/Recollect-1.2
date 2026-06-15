import { NextResponse } from "next/server"
import { ref, deleteObject } from "firebase/storage"
import { storage } from "@/lib/firebase"
import OpenAI from "openai"

export async function POST(request: Request) {
  try {
    const formData = await request.formData()
    const file = formData.get("file") as File | null
    const mediaType = formData.get("mediaType") as string | null
    const storagePath = formData.get("storagePath") as string | null

    if (!file || !mediaType) {
      return NextResponse.json(
        { error: "File and media type are required" },
        { status: 400 }
      )
    }

    const openaiApiKey = process.env.OPENAI_API_KEY

    if (!openaiApiKey) {
      console.error("[v0] OPENAI_API_KEY not configured")
      return NextResponse.json({
        flagged: false,
        message: "Moderation skipped - API key not configured",
      })
    }

    const openai = new OpenAI({ apiKey: openaiApiKey })

    try {
      // Step 1: Transcribe audio/video using Whisper
      const transcription = await openai.audio.transcriptions.create({
        file: file,
        model: "whisper-1",
        language: "en",
      })

      const transcript = transcription.text || ""

      // Step 2: Moderate the transcribed text using Omni Moderation
      if (transcript.trim()) {
        const moderation = await openai.moderations.create({
          model: "omni-moderation-latest",
          input: [{ type: "text", text: transcript }],
        })

        const result = moderation.results[0]

        // Check if flagged by looking at category scores (0.7 threshold for school safety)
        let isFlagged = result.flagged
        if (!isFlagged && result.category_scores) {
          for (const [category, score] of Object.entries(result.category_scores)) {
            if (typeof score === "number" && score > 0.7) {
              isFlagged = true
              break
            }
          }
        }

        // If flagged and we have a storage path, delete the media
        if (isFlagged && storagePath) {
          try {
            const fileRef = ref(storage, storagePath)
            await deleteObject(fileRef)
          } catch (deleteError) {
            console.error("[v0] Error deleting unsafe media:", deleteError)
          }
        }

        return NextResponse.json({
          flagged: isFlagged,
          message: isFlagged
            ? `This ${mediaType} contains unsafe content and cannot be uploaded. Please try a different file.`
            : "Media is safe",
          transcript,
        })
      }

      // No transcript means no spoken content to moderate
      return NextResponse.json({
        flagged: false,
        message: "Media is safe",
        transcript: "",
      })
    } catch (error) {
      console.error("[v0] Media processing error:", error)
      return NextResponse.json({
        flagged: true,
        message: "Media processing failed - please try again",
        error: true,
      })
    }
  } catch (error) {
    console.error("[v0] Media moderation error:", error)
    return NextResponse.json(
      {
        flagged: true,
        message: "Media moderation encountered an error - please try again",
        error: true,
      },
      { status: 500 }
    )
  }
}
