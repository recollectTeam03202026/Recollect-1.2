"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { collection, addDoc, query, orderBy, getDocs, updateDoc, doc, increment, getDoc, arrayUnion, arrayRemove, where } from "firebase/firestore"
import { ref, uploadBytes, getDownloadURL } from "firebase/storage"
import { useAuth } from "@/components/auth-provider"
import { db, storage } from "@/lib/firebase"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Camera, Upload, Loader2, Heart, X, MessageCircle, Send } from "lucide-react"
import { toast } from "sonner"
import { ReportDialog } from "@/components/report-dialog"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"

interface Memory {
  id: string
  userId: string
  userName: string
  userHandle?: string
  imageUrl: string
  title: string
  caption: string
  createdAt: string
  likes: number
  likedBy?: string[]
}

interface Comment {
  id: string
  memoryId: string
  userId: string
  userName: string
  userHandle?: string
  userPhotoURL?: string
  text: string
  createdAt: string
}

export default function FeedPage() {
  const { user, userProfile, loading: authLoading } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [memories, setMemories] = useState<Memory[]>([])
  const [loading, setLoading] = useState(true)
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [title, setTitle] = useState("")
  const [caption, setCaption] = useState("")
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [showPreview, setShowPreview] = useState(false)
  const [likedMemories, setLikedMemories] = useState<Set<string>>(new Set())
  const [selectedMemory, setSelectedMemory] = useState<Memory | null>(null)
  const [comments, setComments] = useState<Comment[]>([])
  const [commentText, setCommentText] = useState("")
  const [loadingComments, setLoadingComments] = useState(false)
  const [submittingComment, setSubmittingComment] = useState(false)

  useEffect(() => {
    const handleOpenDialog = () => {
      setUploadDialogOpen(true)
    }

    window.addEventListener("openCreateMemoryDialog", handleOpenDialog)
    return () => window.removeEventListener("openCreateMemoryDialog", handleOpenDialog)
  }, [])

  useEffect(() => {
    if (searchParams.get("create") === "true") {
      setUploadDialogOpen(true)
      // Clean up URL
      router.replace("/feed")
    }
  }, [searchParams, router])

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login")
      return
    }

    if (user) {
      fetchMemories()
    }
  }, [user, authLoading, router])

  const handleLikeMemory = async (memoryId: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (!user) return

    // Prevent double-clicking while updating
    if (likedMemories.has(memoryId + "_pending")) return

    const isLiked = likedMemories.has(memoryId)

    // Optimistic update immediately
    setLikedMemories(prev => {
      const next = new Set(prev)
      if (isLiked) {
        next.delete(memoryId)
      } else {
        next.add(memoryId)
      }
      next.add(memoryId + "_pending")
      return next
    })
    setMemories(prev => prev.map(m =>
      m.id === memoryId ? { ...m, likes: isLiked ? m.likes - 1 : m.likes + 1 } : m
    ))

    try {
      const memoryRef = doc(db, "memories", memoryId)
      await updateDoc(memoryRef, {
        likes: isLiked ? increment(-1) : increment(1),
        likedBy: isLiked ? arrayRemove(user.uid) : arrayUnion(user.uid),
      })
    } catch (error) {
      // Revert optimistic update on error
      setLikedMemories(prev => {
        const next = new Set(prev)
        if (isLiked) {
          next.add(memoryId)
        } else {
          next.delete(memoryId)
        }
        return next
      })
      setMemories(prev => prev.map(m =>
        m.id === memoryId ? { ...m, likes: isLiked ? m.likes + 1 : m.likes - 1 } : m
      ))
      console.error("[v0] Error liking memory:", error)
      toast.error("Failed to like memory")
    } finally {
      setLikedMemories(prev => {
        const next = new Set(prev)
        next.delete(memoryId + "_pending")
        return next
      })
    }
  }

  useEffect(() => {
    // Load which memories the user has liked
    if (user && memories.length > 0) {
      const liked = new Set<string>()
      memories.forEach(memory => {
        if ((memory.likedBy || []).includes(user.uid)) {
          liked.add(memory.id)
        }
      })
      setLikedMemories(liked)
    }
  }, [user, memories])

  const fetchMemories = async () => {
    try {
      const memoriesQuery = query(collection(db, "memories"), orderBy("createdAt", "desc"))
      const snapshot = await getDocs(memoriesQuery)
      const memoriesData = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as Memory[]
      setMemories(memoriesData)
    } catch (error) {
      console.error("[v0] Error fetching memories:", error)
      toast.error("Failed to load memories")
    } finally {
      setLoading(false)
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        toast.error("File size must be less than 5MB")
        return
      }
      if (!file.type.startsWith("image/")) {
        toast.error("Please select an image file")
        return
      }
      setSelectedFile(file)
      setPreviewUrl(URL.createObjectURL(file))
    }
  }

  const runModeration = async (text: string): Promise<boolean> => {
    try {
      const res = await fetch("/api/moderate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text }),
      })
      if (!res.ok) return false
      const data = await res.json()
      // Check if any category score exceeds 79%
      if (data.category_scores) {
        for (const score of Object.values(data.category_scores) as number[]) {
          if (score > 0.79) return true
        }
      }
      return data.flagged === true
    } catch {
      return false
    }
  }

  const handleUpload = async () => {
    if (!selectedFile || !title.trim() || !caption.trim() || !user || !userProfile) {
      toast.error("Please fill in all fields")
      return
    }

    setUploading(true)

    try {
      // Run moderation on title + caption before uploading
      const textToModerate = `${title.trim()} ${caption.trim()}`
      const flagged = await runModeration(textToModerate)

      if (flagged) {
        // Add a strike to the user's account
        await updateDoc(doc(db, "users", user.uid), {
          strikes: increment(1),
        })
        // Send automated system message to the user
        await addDoc(collection(db, "systemMessages"), {
          userId: user.uid,
          message:
            "Your recent post was automatically removed because it violated our community guidelines. A strike has been added to your account. Repeated violations may result in a ban.",
          createdAt: new Date().toISOString(),
          read: false,
          type: "moderation_warning",
        })
        toast.error(
          "Your post was flagged and could not be published. It violates community guidelines. A strike has been added to your account.",
          { duration: 6000 }
        )
        setUploading(false)
        return
      }

      // Upload image to Firebase Storage
      const fileName = `${Date.now()}-${selectedFile.name}`
      const storageRef = ref(storage, `memories/${user.uid}/${fileName}`)
      await uploadBytes(storageRef, selectedFile)
      const imageUrl = await getDownloadURL(storageRef)

      // Moderate the image
      const imageModRes = await fetch("/api/moderate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageUrl,
          storagePath: `memories/${user.uid}/${fileName}`,
        }),
      })

      if (!imageModRes.ok) {
        const errorData = await imageModRes.json().catch(() => ({}))
        console.error("[v0] Image moderation failed:", imageModRes.status, errorData)
        toast.error("Image moderation failed. Please try again.")
        setUploading(false)
        return
      }

      const imageModData = await imageModRes.json()
      if (imageModData.flagged) {
        await updateDoc(doc(db, "users", user.uid), {
          strikes: increment(1),
        })
        await addDoc(collection(db, "systemMessages"), {
          userId: user.uid,
          message:
            "Your recent post was automatically removed because the image violated our community guidelines. A strike has been added to your account. Repeated violations may result in a ban.",
          createdAt: new Date().toISOString(),
          read: false,
          type: "moderation_warning",
        })
        toast.error(imageModData.message, { duration: 6000 })
        setUploading(false)
        return
      }

      const userName = userProfile.fullName || user.email?.split("@")[0] || "Anonymous"

      const memoryData = {
        userId: user.uid,
        userName: userName,
        userHandle: userProfile.handle || null,
        imageUrl: imageUrl,
        title: title.trim(),
        caption: caption.trim(),
        createdAt: new Date().toISOString(),
        likes: 0,
      }

      await addDoc(collection(db, "memories"), memoryData)

      await updateDoc(doc(db, "users", user.uid), {
        memoriesCount: increment(1),
      })

      toast.success("Memory shared successfully!")

      setUploadDialogOpen(false)
      setSelectedFile(null)
      setTitle("")
      setCaption("")
      setPreviewUrl(null)
      setShowPreview(false)

      await fetchMemories()
    } catch (error) {
      console.error("[v0] Upload error:", error)
      toast.error("Failed to upload memory. Please try again.")
    } finally {
      setUploading(false)
    }
  }

  const openMemory = async (memory: Memory) => {
    setSelectedMemory(memory)
    setComments([])
    setCommentText("")
    setLoadingComments(true)
    try {
      const q = query(
        collection(db, "comments"),
        where("memoryId", "==", memory.id),
        orderBy("createdAt", "asc")
      )
      const snap = await getDocs(q)
      setComments(snap.docs.map(d => ({ id: d.id, ...d.data() }) as Comment))
    } catch {
      // Index may not exist yet — fall back to unordered
      try {
        const q2 = query(collection(db, "comments"), where("memoryId", "==", memory.id))
        const snap2 = await getDocs(q2)
        const loaded = snap2.docs.map(d => ({ id: d.id, ...d.data() }) as Comment)
        loaded.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        setComments(loaded)
      } catch (err) {
        console.error("[v0] Error loading comments:", err)
      }
    } finally {
      setLoadingComments(false)
    }
  }

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user || !userProfile || !selectedMemory || !commentText.trim()) return
    setSubmittingComment(true)
    try {
      const newComment = {
        memoryId: selectedMemory.id,
        userId: user.uid,
        userName: userProfile.fullName || user.email?.split("@")[0] || "Anonymous",
        userHandle: userProfile.handle || null,
        userPhotoURL: userProfile.photoURL || null,
        text: commentText.trim(),
        createdAt: new Date().toISOString(),
      }
      const ref = await addDoc(collection(db, "comments"), newComment)
      setComments(prev => [...prev, { id: ref.id, ...newComment }])
      setCommentText("")
    } catch (err) {
      console.error("[v0] Error submitting comment:", err)
      toast.error("Failed to post comment")
    } finally {
      setSubmittingComment(false)
    }
  }

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Camera className="w-12 h-12 text-primary mx-auto mb-4 animate-pulse" />
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  if (!user) {
    return null
  }

  const rotationClasses = [
    "rotate-[-2deg]",
    "rotate-[1deg]",
    "rotate-[-1deg]",
    "rotate-[2deg]",
    "rotate-[-3deg]",
    "rotate-[3deg]",
  ]

  return (
    <div className="min-h-screen bg-background lg:ml-72">
      <div className="container mx-auto px-4 py-8 max-w-2xl pt-20 lg:pt-8">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-foreground mb-4">Memory Feed</h1>
          <p className="text-muted-foreground mb-6">Share and explore school memories with your classmates</p>

          <Dialog open={uploadDialogOpen} onOpenChange={setUploadDialogOpen}>
            <DialogTrigger asChild>
              <Button size="lg" className="gap-2">
                <Upload className="w-4 h-4" />
                Share a Memory
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Share a Memory</DialogTitle>
                <DialogDescription>Upload a photo, add a title and caption to share your moment</DialogDescription>
              </DialogHeader>

              {showPreview ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold">Preview</h3>
                    <Button variant="outline" size="sm" onClick={() => setShowPreview(false)}>
                      Back to Edit
                    </Button>
                  </div>
                  <div className="bg-card p-4 rounded-lg shadow-lg max-w-md mx-auto">
                    <div className="aspect-square bg-accent rounded-md mb-3 overflow-hidden">
                      <img
                        src={previewUrl || "/placeholder.svg"}
                        alt="Preview"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <h4 className="text-lg font-semibold text-center mb-2">{title}</h4>
                    <p className="text-sm text-center font-handwriting text-foreground mb-2">{caption}</p>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{userProfile?.fullName || user?.email?.split("@")[0]}</span>
                      <button className="flex items-center gap-1">
                        <Heart className="w-3 h-3" />0
                      </button>
                    </div>
                  </div>
                  <Button onClick={handleUpload} disabled={uploading} className="w-full">
                    {uploading ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 mr-2" />
                        Publish Memory
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {previewUrl && (
                    <div className="aspect-square bg-accent rounded-md overflow-hidden max-w-md mx-auto">
                      <img
                        src={previewUrl || "/placeholder.svg"}
                        alt="Preview"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="photo">Photo *</Label>
                    <Input id="photo" type="file" accept="image/*" onChange={handleFileSelect} disabled={uploading} />
                    <p className="text-xs text-muted-foreground">Maximum file size: 5MB (Required)</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="title">Title *</Label>
                    <Input
                      id="title"
                      type="text"
                      placeholder="Give your memory a title..."
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      disabled={uploading}
                      maxLength={50}
                    />
                    <p className="text-xs text-muted-foreground">{title.length}/50 characters</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="caption">Caption *</Label>
                    <Textarea
                      id="caption"
                      placeholder="Add a caption to your memory..."
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      disabled={uploading}
                      rows={3}
                      maxLength={200}
                    />
                    <p className="text-xs text-muted-foreground">{caption.length}/200 characters</p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setShowPreview(true)}
                      disabled={!selectedFile || !title.trim() || !caption.trim()}
                      className="flex-1"
                    >
                      Preview
                    </Button>
                    <Button
                      onClick={handleUpload}
                      disabled={!selectedFile || !title.trim() || !caption.trim() || uploading}
                      className="flex-1"
                    >
                      {uploading ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Uploading...
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4 mr-2" />
                          Upload Memory
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </div>

        {memories.length === 0 ? (
          <Card>
            <CardContent className="py-16 text-center">
              <Camera className="w-16 h-16 text-muted-foreground mx-auto mb-4 opacity-50" />
              <h3 className="text-xl font-semibold text-foreground mb-2">No memories yet</h3>
              <p className="text-muted-foreground mb-6">Be the first to share a memory!</p>
              <Button onClick={() => setUploadDialogOpen(true)} className="gap-2">
                <Upload className="w-4 h-4" />
                Upload Your First Photo
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {memories.map((memory, index) => (
              <div
                key={memory.id}
                onClick={() => openMemory(memory)}
                className={`bg-card p-4 rounded-lg shadow-lg transform ${rotationClasses[index % rotationClasses.length]} hover:rotate-0 hover:scale-105 transition-all duration-300 cursor-pointer`}
              >
                <div className="aspect-square bg-accent rounded-md mb-3 overflow-hidden">
                  <img
                    src={memory.imageUrl || "/placeholder.svg"}
                    alt={memory.caption}
                    className="w-full h-full object-cover"
                  />
                </div>
                {(memory as any).title && (
                  <h4 className="text-base font-semibold text-center mb-1">{(memory as any).title}</h4>
                )}
                <p className="text-sm text-center font-handwriting text-foreground mb-2 line-clamp-2">
                  {memory.caption}
                </p>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{memory.userName}</span>
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={(e) => handleLikeMemory(memory.id, e)}
                      className={`flex items-center gap-1 transition-colors ${
                        likedMemories.has(memory.id) 
                          ? "text-destructive" 
                          : "hover:text-destructive"
                      }`}
                    >
                      <Heart className={`w-3 h-3 ${likedMemories.has(memory.id) ? "fill-current" : ""}`} />
                      {memory.likes}
                    </button>
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <MessageCircle className="w-3 h-3" />
                    </span>
                    {user?.uid !== memory.userId && (
                      <span onClick={(e) => e.stopPropagation()}>
                        <ReportDialog
                          contentId={memory.id}
                          contentType="memory"
                          contentOwnerId={memory.userId}
                          contentOwnerName={memory.userName}
                          contentLink={`/feed?memory=${memory.id}`}
                        />
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Fullscreen post view */}
      {selectedMemory && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setSelectedMemory(null)}
        >
          <div
            className="bg-card rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col md:flex-row overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Image panel */}
            <div className="md:w-1/2 bg-black flex items-center justify-center flex-shrink-0">
              <img
                src={selectedMemory.imageUrl}
                alt={selectedMemory.title}
                className="w-full h-64 md:h-full object-cover"
              />
            </div>

            {/* Right panel */}
            <div className="md:w-1/2 flex flex-col min-h-0">
              {/* Header */}
              <div className="flex items-center justify-between px-4 py-3 border-b flex-shrink-0">
                <div className="flex items-center gap-3">
                  <Avatar className="w-8 h-8">
                    <AvatarFallback className="text-xs font-bold">
                      {selectedMemory.userName.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="text-sm font-semibold leading-tight">{selectedMemory.userName}</p>
                    {selectedMemory.userHandle && (
                      <p className="text-xs text-muted-foreground">@{selectedMemory.userHandle}</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedMemory(null)}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Caption */}
              <div className="px-4 py-3 border-b flex-shrink-0">
                {selectedMemory.title && (
                  <p className="font-semibold text-sm mb-1">{selectedMemory.title}</p>
                )}
                <p className="text-sm text-muted-foreground leading-relaxed">{selectedMemory.caption}</p>
              </div>

              {/* Comments list */}
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
                {loadingComments ? (
                  <div className="flex justify-center py-4">
                    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                  </div>
                ) : comments.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-4">No comments yet. Be the first!</p>
                ) : (
                  comments.map(comment => (
                    <div key={comment.id} className="flex gap-2">
                      <Avatar className="w-7 h-7 flex-shrink-0">
                        <AvatarImage src={comment.userPhotoURL} />
                        <AvatarFallback className="text-xs">{comment.userName.charAt(0)}</AvatarFallback>
                      </Avatar>
                      <div>
                        <span className="text-xs font-semibold mr-1.5">{comment.userName}</span>
                        <span className="text-xs text-foreground">{comment.text}</span>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {new Date(comment.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Like + comment count */}
              <div className="px-4 py-2 border-t flex items-center gap-4 flex-shrink-0">
                <button
                  onClick={(e) => {
                    handleLikeMemory(selectedMemory.id, e)
                    // Sync selected memory likes
                    setSelectedMemory(prev => prev ? {
                      ...prev,
                      likes: likedMemories.has(selectedMemory.id) ? prev.likes - 1 : prev.likes + 1
                    } : null)
                  }}
                  className={`flex items-center gap-1.5 text-sm transition-colors ${
                    likedMemories.has(selectedMemory.id) ? "text-destructive" : "hover:text-destructive"
                  }`}
                >
                  <Heart className={`w-5 h-5 ${likedMemories.has(selectedMemory.id) ? "fill-current" : ""}`} />
                  <span className="font-semibold">{selectedMemory.likes}</span>
                </button>
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <MessageCircle className="w-5 h-5" />
                  <span className="font-semibold">{comments.length}</span>
                </span>
              </div>

              {/* Comment input */}
              <form onSubmit={handleSubmitComment} className="flex items-center gap-2 px-4 py-3 border-t flex-shrink-0">
                <Avatar className="w-7 h-7 flex-shrink-0">
                  <AvatarImage src={userProfile?.photoURL} />
                  <AvatarFallback className="text-xs">
                    {userProfile?.fullName?.charAt(0) || "?"}
                  </AvatarFallback>
                </Avatar>
                <input
                  type="text"
                  placeholder="Add a comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                  maxLength={300}
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || submittingComment}
                  className="text-primary disabled:opacity-40 hover:text-primary/80 transition-colors"
                  aria-label="Post comment"
                >
                  {submittingComment ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
