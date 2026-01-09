import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { X } from 'lucide-react'

const SPECIALTY_OPTIONS = [
  'Auto',
  'Home',
  'Life',
  'Health',
  'Commercial',
  'Renters',
  'Umbrella',
  'Disability',
  'Long-Term Care',
  'Medicare',
] as const

export type Specialty = (typeof SPECIALTY_OPTIONS)[number]

export interface AgentProfileFormData {
  name: string
  phone: string
  bio: string
  specialties: Specialty[]
}

interface AgentProfileFormProps {
  initialData?: Partial<AgentProfileFormData>
  onSubmit: (data: AgentProfileFormData) => Promise<void>
  isSubmitting?: boolean
}

export function AgentProfileForm({
  initialData,
  onSubmit,
  isSubmitting = false,
}: AgentProfileFormProps) {
  const [name, setName] = useState(initialData?.name || '')
  const [phone, setPhone] = useState(initialData?.phone || '')
  const [bio, setBio] = useState(initialData?.bio || '')
  const [specialties, setSpecialties] = useState<Specialty[]>(
    initialData?.specialties || []
  )
  const [errors, setErrors] = useState<Record<string, string>>({})

  const toggleSpecialty = (specialty: Specialty) => {
    setSpecialties((prev) =>
      prev.includes(specialty)
        ? prev.filter((s) => s !== specialty)
        : [...prev, specialty]
    )
  }

  const removeSpecialty = (specialty: Specialty) => {
    setSpecialties((prev) => prev.filter((s) => s !== specialty))
  }

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {}

    if (!name.trim()) {
      newErrors.name = 'Name is required'
    } else if (name.trim().length < 2) {
      newErrors.name = 'Name must be at least 2 characters'
    }

    if (phone && !/^[\d\s\-\+\(\)]+$/.test(phone)) {
      newErrors.phone = 'Please enter a valid phone number'
    }

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!validateForm()) {
      return
    }

    await onSubmit({
      name: name.trim(),
      phone: phone.trim(),
      bio: bio.trim(),
      specialties,
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Name Field */}
      <div className="space-y-2">
        <Label htmlFor="name">
          Name <span className="text-destructive">*</span>
        </Label>
        <Input
          id="name"
          type="text"
          placeholder="Enter your full name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={isSubmitting}
          aria-invalid={!!errors.name}
          aria-describedby={errors.name ? 'name-error' : undefined}
        />
        {errors.name && (
          <p id="name-error" className="text-sm text-destructive">
            {errors.name}
          </p>
        )}
      </div>

      {/* Phone Field */}
      <div className="space-y-2">
        <Label htmlFor="phone">Phone Number</Label>
        <Input
          id="phone"
          type="tel"
          placeholder="(555) 123-4567"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          disabled={isSubmitting}
          aria-invalid={!!errors.phone}
          aria-describedby={errors.phone ? 'phone-error' : undefined}
        />
        {errors.phone && (
          <p id="phone-error" className="text-sm text-destructive">
            {errors.phone}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Optional - used for contact purposes
        </p>
      </div>

      {/* Bio Field */}
      <div className="space-y-2">
        <Label htmlFor="bio">About You</Label>
        <Textarea
          id="bio"
          placeholder="Tell us about yourself, your experience, and what makes you unique as an insurance agent..."
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          disabled={isSubmitting}
          rows={4}
          className="resize-none"
        />
        <p className="text-xs text-muted-foreground">
          Optional - this helps personalize your AI assistant
        </p>
      </div>

      {/* Specialties Field */}
      <div className="space-y-3">
        <Label>Specialties</Label>
        <p className="text-xs text-muted-foreground -mt-1">
          Select the insurance types you specialize in
        </p>

        {/* Selected Specialties */}
        {specialties.length > 0 && (
          <div className="flex flex-wrap gap-2 pb-2">
            {specialties.map((specialty) => (
              <Badge
                key={specialty}
                variant="default"
                className="cursor-pointer pr-1"
              >
                {specialty}
                <button
                  type="button"
                  onClick={() => removeSpecialty(specialty)}
                  className="ml-1 rounded-full hover:bg-primary-foreground/20 p-0.5"
                  aria-label={`Remove ${specialty}`}
                  disabled={isSubmitting}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}

        {/* Specialty Options */}
        <div className="flex flex-wrap gap-2">
          {SPECIALTY_OPTIONS.filter((s) => !specialties.includes(s)).map(
            (specialty) => (
              <Badge
                key={specialty}
                variant="outline"
                className="cursor-pointer hover:bg-accent"
                onClick={() => !isSubmitting && toggleSpecialty(specialty)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    if (!isSubmitting) toggleSpecialty(specialty)
                  }
                }}
                aria-pressed={specialties.includes(specialty)}
              >
                + {specialty}
              </Badge>
            )
          )}
        </div>
      </div>

      {/* Submit Button */}
      <Button
        type="submit"
        className="w-full"
        size="lg"
        disabled={isSubmitting}
      >
        {isSubmitting ? (
          <>
            <Spinner size="sm" className="mr-2" />
            Setting up your profile...
          </>
        ) : (
          'Complete Setup'
        )}
      </Button>
    </form>
  )
}
