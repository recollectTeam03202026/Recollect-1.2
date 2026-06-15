import { NextResponse } from "next/server"
import { ref, deleteObject } from "firebase/storage"
import { storage } from "@/lib/firebase"
import OpenAI from "openai"

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
})

export async function POST(request: Request) {
  try {
    const { imageUrl, storagePath } = await request.json()

    if (!imageUrl) {
      return NextResponse.json({ error: "Image URL is required" }, { status: 400 })
    }

    // Use OpenAI Omni Moderation API for image moderation
    const moderation = await openai.moderations.create({
      model: "omni-moderation-latest",
      input: [
        {
          type: "image_url",
          image_url: {
            url: imageUrl,
          },
        },
      ],
    })

    const result = moderation.results[0]
    const isFlagged = result.flagged

    // Check for high category scores (threshold 0.7 for school safety)
    const highScoreCategories: string[] = []
    if (result.category_scores) {
      const scores = result.category_scores as Record<string, number>
      for (const [category, score] of Object.entries(scores)) {
        if (score > 0.7) {
          highScoreCategories.push(category)
        }
      }
    }

    // Flag if either the API flagged it or we have high scores
    const shouldFlag = isFlagged || highScoreCategories.length > 0

    // If flagged and we have a storage path, delete the image
    if (shouldFlag && storagePath) {
      try {
        const fileRef = ref(storage, storagePath)
        await deleteObject(fileRef)
      } catch (deleteError) {
        console.error("Error deleting unsafe image:", deleteError)
      }
    }

    return NextResponse.json({
      flagged: shouldFlag,
      categories: result.categories,
      categoryScores: result.category_scores,
      flaggedCategories: highScoreCategories,
      message: shouldFlag
        ? `This image contains unsafe content (${highScoreCategories.join(", ") || "flagged by moderation"}) and cannot be uploaded.`
        : "Image is safe",
    })
  } catch (error) {
    console.error("Image moderation error:", error)
    return NextResponse.json(
      {
        flagged: true,
        message: "Image moderation encountered an error - please try again",
        error: true,
      },
      { status: 500 }
    )
  }
}
