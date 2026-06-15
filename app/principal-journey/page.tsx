"use client"

import { useEffect, useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import {
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  addDoc,
  deleteDoc,
  query,
  where,
} from "firebase/firestore"
import { useAuth } from "@/components/auth-provider"
import { db } from "@/lib/firebase"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Loader2,
  QrCode,
  BookOpen,
  Copy,
  Check,
  CalendarDays,
  Plus,
  Trash2,
  Star,
  Calendar,
} from "lucide-react"
import { toast } from "sonner"

interface YearBook {
  id: string
  year: number
  slug: string
  createdAt: string
  auto?: boolean
}

interface SpecialEvent {
  id: string
  title: string
  description: string
  slug: string
  createdAt: string
  createdBy: string
}

// Returns the current year and all years from 2020 up to now that have books
function buildYearList(books: YearBook[]): number[] {
  const current = new Date().getFullYear()
  const bookYears = new Set(books.map((b) => b.year))
  const years: number[] = []
  for (let y = 2020; y <= current; y++) {
    if (bookYears.has(y)) years.push(y)
  }
  if (!bookYears.has(current)) years.push(current)
  return years.sort((a, b) => b - a)
}

export default function PrincipalJourneyPage() {
  const { user, userProfile, loading: authLoading, isPrincipal } = useAuth()
  const router = useRouter()

  const [yearBooks, setYearBooks] = useState<YearBook[]>([])
  const [specialEvents, setSpecialEvents] = useState<SpecialEvent[]>([])
  const [loadingData, setLoadingData] = useState(true)

  // QR dialog
  const [qrOpen, setQrOpen] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [qrTitle, setQrTitle] = useState("")
  const [qrUrl, setQrUrl] = useState("")
  const [copied, setCopied] = useState(false)

  // Special event creation dialog
  const [createEventOpen, setCreateEventOpen] = useState(false)
  const [eventTitle, setEventTitle] = useState("")
  const [eventDescription, setEventDescription] = useState("")
  const [creatingEvent, setCreatingEvent] = useState(false)

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<SpecialEvent | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (!authLoading && !user) router.replace("/login")
    if (!authLoading && user && !isPrincipal) {
      toast.error("Principal Journey is only available for principals")
      router.replace("/feed")
    }
  }, [user, authLoading, isPrincipal, router])

  // Ensure the current year's book exists; auto-create if missing
  const ensureCurrentYearBook = useCallback(
    async (existingBooks: YearBook[]) => {
      if (!user) return existingBooks
      const currentYear = new Date().getFullYear()
      const alreadyExists = existingBooks.some((b) => b.year === currentYear)
      if (alreadyExists) return existingBooks

      const slug =
        `principal-${currentYear}-` +
        Math.random().toString(36).slice(2, 7)

      const newBookRef = await addDoc(collection(db, "principalYearBooks"), {
        principalId: user.uid,
        year: currentYear,
        slug,
        displayName: userProfile?.fullName || "",
        photoURL: userProfile?.photoURL || "",
        createdAt: new Date().toISOString(),
        auto: true,
      })

      const newBook: YearBook = {
        id: newBookRef.id,
        year: currentYear,
        slug,
        createdAt: new Date().toISOString(),
        auto: true,
      }
      return [...existingBooks, newBook]
    },
    [user, userProfile],
  )

  const fetchData = useCallback(async () => {
    if (!user) return
    setLoadingData(true)
    try {
      // Fetch year books
      const booksSnap = await getDocs(
        query(collection(db, "principalYearBooks"), where("principalId", "==", user.uid)),
      )
      let books: YearBook[] = booksSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() }) as YearBook,
      )
      books = await ensureCurrentYearBook(books)
      setYearBooks(books)

      // Fetch special events
      const eventsSnap = await getDocs(
        query(collection(db, "principalSpecialEvents"), where("createdBy", "==", user.uid)),
      )
      const events: SpecialEvent[] = eventsSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() }) as SpecialEvent,
      )
      events.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
      setSpecialEvents(events)
    } catch (err) {
      console.error("[v0] Error loading principal journey:", err)
      toast.error("Failed to load journey data")
    } finally {
      setLoadingData(false)
    }
  }, [user, ensureCurrentYearBook])

  useEffect(() => {
    if (user && userProfile) fetchData()
  }, [user, userProfile, fetchData])

  const openQR = async (slug: string, title: string) => {
    const url = `${window.location.origin}/memory/${slug}`
    setQrTitle(title)
    setQrUrl(url)
    setQrDataUrl(null)
    setQrOpen(true)
    try {
      const QRCode = (await import("qrcode")).default
      const dataUrl = await QRCode.toDataURL(url, {
        width: 280,
        margin: 2,
        color: { dark: "#000000", light: "#ffffff" },
      })
      setQrDataUrl(dataUrl)
    } catch (err) {
      console.error("[v0] QR generation error:", err)
      toast.error("Failed to generate QR code")
    }
  }

  const handleCopy = async () => {
    if (!qrUrl) return
    await navigator.clipboard.writeText(qrUrl)
    setCopied(true)
    toast.success("Link copied!")
    setTimeout(() => setCopied(false), 2000)
  }

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!eventTitle.trim() || !user) return
    setCreatingEvent(true)
    try {
      const slug =
        `event-${eventTitle.toLowerCase().replace(/\s+/g, "-").slice(0, 20)}-` +
        Math.random().toString(36).slice(2, 7)
      const ref = await addDoc(collection(db, "principalSpecialEvents"), {
        title: eventTitle.trim(),
        description: eventDescription.trim(),
        slug,
        createdBy: user.uid,
        principalName: userProfile?.fullName || "",
        photoURL: userProfile?.photoURL || "",
        createdAt: new Date().toISOString(),
      })
      const newEvent: SpecialEvent = {
        id: ref.id,
        title: eventTitle.trim(),
        description: eventDescription.trim(),
        slug,
        createdAt: new Date().toISOString(),
        createdBy: user.uid,
      }
      setSpecialEvents((prev) => [newEvent, ...prev])
      setEventTitle("")
      setEventDescription("")
      setCreateEventOpen(false)
      toast.success("Special event created!")
    } catch (err) {
      console.error("[v0] Error creating special event:", err)
      toast.error("Failed to create event")
    } finally {
      setCreatingEvent(false)
    }
  }

  const handleDeleteEvent = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await deleteDoc(doc(db, "principalSpecialEvents", deleteTarget.id))
      setSpecialEvents((prev) => prev.filter((e) => e.id !== deleteTarget.id))
      toast.success("Event deleted")
      setDeleteTarget(null)
    } catch (err) {
      console.error("[v0] Error deleting event:", err)
      toast.error("Failed to delete event")
    } finally {
      setDeleting(false)
    }
  }

  if (authLoading || loadingData) {
    return (
      <div className="min-h-screen bg-background lg:ml-72 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  const displayedYears = buildYearList(yearBooks)
  const currentYear = new Date().getFullYear()

  return (
    <div className="min-h-screen bg-background lg:ml-72">
      <div className="container mx-auto px-4 py-8 max-w-2xl pt-20 lg:pt-8">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-foreground mb-2">Principal Journey</h1>
          <p className="text-muted-foreground">
            Your yearly memory books and special event books. Share QR codes so others can leave memories.
          </p>
        </div>

        {/* Year Books Section */}
        <section className="mb-10">
          <div className="flex items-center gap-2 mb-4">
            <CalendarDays className="w-5 h-5 text-primary" />
            <h2 className="text-xl font-bold">Yearly Books</h2>
          </div>

          <div className="relative">
            {/* Vertical connector */}
            <div className="absolute left-6 top-6 bottom-6 w-0.5 bg-border" />

            <div className="space-y-5">
              {displayedYears.map((year) => {
                const book = yearBooks.find((b) => b.year === year)
                const isCurrent = year === currentYear

                return (
                  <div key={year} className="relative flex items-start gap-5 pl-1">
                    {/* Timeline dot */}
                    <div
                      className={`relative z-10 flex-shrink-0 w-11 h-11 rounded-full border-2 flex items-center justify-center text-xs font-bold transition-all ${
                        isCurrent
                          ? "bg-primary border-primary text-primary-foreground shadow-md scale-110"
                          : "bg-primary/15 border-primary text-primary"
                      }`}
                    >
                      {String(year).slice(2)}
                    </div>

                    <Card
                      className={`flex-1 transition-all ${
                        isCurrent ? "border-primary shadow-sm" : "border-primary/25"
                      }`}
                    >
                      <CardHeader className="pb-3 pt-4">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-base font-bold">{year}</CardTitle>
                          {isCurrent ? (
                            <Badge className="bg-primary text-primary-foreground text-xs">Current</Badge>
                          ) : (
                            <Badge variant="outline" className="text-primary border-primary text-xs">
                              Completed
                            </Badge>
                          )}
                        </div>
                      </CardHeader>

                      {book && (
                        <CardContent className="pb-4">
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1 gap-1.5 text-xs h-9"
                              onClick={() => openQR(book.slug, `${year} Memory Book`)}
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              Share QR
                            </Button>
                            <Button
                              size="sm"
                              className="flex-1 gap-1.5 text-xs h-9"
                              onClick={() => router.push(`/memory/${book.slug}?owner=true`)}
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              Memory Book
                            </Button>
                          </div>
                        </CardContent>
                      )}
                    </Card>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* Special Events Section */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Star className="w-5 h-5 text-primary" />
              <h2 className="text-xl font-bold">Special Events</h2>
            </div>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => setCreateEventOpen(true)}
            >
              <Plus className="w-4 h-4" />
              New Event
            </Button>
          </div>

          {specialEvents.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12 text-center gap-3">
                <Calendar className="w-10 h-10 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">
                  No special events yet. Create one to generate a custom QR code for it.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCreateEventOpen(true)}
                  className="gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Create First Event
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {specialEvents.map((event) => (
                <Card key={event.id}>
                  <CardHeader className="pb-2 pt-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1">
                        <CardTitle className="text-base font-bold">{event.title}</CardTitle>
                        {event.description && (
                          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                            {event.description}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={() => setDeleteTarget(event)}
                        className="text-muted-foreground hover:text-destructive transition-colors flex-shrink-0 mt-0.5"
                        aria-label="Delete event"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </CardHeader>
                  <CardContent className="pb-4">
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 gap-1.5 text-xs h-9"
                        onClick={() => openQR(event.slug, event.title)}
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        Share QR
                      </Button>
                      <Button
                        size="sm"
                        className="flex-1 gap-1.5 text-xs h-9"
                        onClick={() => router.push(`/memory/${event.slug}?owner=true`)}
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        View Book
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* QR Dialog */}
      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="max-w-xs text-center">
          <DialogHeader>
            <DialogTitle>{qrTitle}</DialogTitle>
            <DialogDescription>
              Scan to leave memories in this book.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-2">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="QR Code"
                className="w-56 h-56 rounded-lg border shadow-sm"
              />
            ) : (
              <div className="w-56 h-56 bg-muted rounded-lg flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            )}
            <p className="text-xs text-muted-foreground break-all px-2">{qrUrl}</p>
            <Button variant="outline" size="sm" className="gap-2" onClick={handleCopy}>
              {copied ? (
                <Check className="w-4 h-4 text-primary" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              {copied ? "Copied!" : "Copy Link"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Create Special Event Dialog */}
      <Dialog open={createEventOpen} onOpenChange={setCreateEventOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Create Special Event</DialogTitle>
            <DialogDescription>
              Give your event a title and optional description. A unique QR code will be generated for it.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateEvent} className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <Label htmlFor="event-title">Event Title</Label>
              <Input
                id="event-title"
                placeholder="e.g. Graduation Ceremony 2026"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                maxLength={80}
                required
                disabled={creatingEvent}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="event-description">
                Description{" "}
                <span className="text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Textarea
                id="event-description"
                placeholder="A brief description of the event..."
                value={eventDescription}
                onChange={(e) => setEventDescription(e.target.value)}
                maxLength={300}
                rows={3}
                disabled={creatingEvent}
              />
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setCreateEventOpen(false)}
                disabled={creatingEvent}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="flex-1"
                disabled={!eventTitle.trim() || creatingEvent}
              >
                {creatingEvent ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin mr-2" />
                    Creating...
                  </>
                ) : (
                  "Create Event"
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Special Event</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &ldquo;{deleteTarget?.title}&rdquo;? This will also remove
              the QR code link permanently. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteEvent}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
