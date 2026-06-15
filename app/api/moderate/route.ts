import { NextResponse } from "next/server"
import OpenAI from "openai"

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
})

export async function POST(request: Request) {
  try {
    const { content } = await request.json()

    if (!content) {
      return NextResponse.json({ error: "Content is required" }, { status: 400 })
    }

    if (!process.env.OPENAI_API_KEY) {
      console.error("OPENAI_API_KEY not configured")
      return NextResponse.json({
        flagged: false,
        categories: {},
        category_scores: {},
      })
    }

    // Use OpenAI Omni Moderation API
    const moderation = await openai.moderations.create({
      model: "omni-moderation-latest",
      input: [
        {
          type: "text",
          text: content,
        },
      ],
    })

    const result = moderation.results[0]

    return NextResponse.json({
      flagged: result.flagged,
      categories: result.categories,
      category_scores: result.category_scores,
    })
  } catch (error) {
    console.error("Moderation API error:", error)
    return NextResponse.json({
      flagged: false,
      categories: {},
      category_scores: {},
    })
  }
}
