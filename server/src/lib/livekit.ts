import { AccessToken, RoomServiceClient } from 'livekit-server-sdk'

const apiKey = process.env.LIVEKIT_API_KEY
const apiSecret = process.env.LIVEKIT_API_SECRET
const livekitUrl = process.env.LIVEKIT_URL

/**
 * Check if LiveKit is properly configured
 */
export function isLiveKitConfigured(): boolean {
  return !!(apiKey && apiSecret && apiKey !== 'your-api-key')
}

/**
 * Generate a room access token
 */
export async function generateRoomToken(
  roomName: string,
  participantIdentity: string,
  options?: {
    canPublish?: boolean
    canSubscribe?: boolean
    metadata?: string
  },
): Promise<string> {
  if (!apiKey || !apiSecret) {
    throw new Error('LiveKit credentials not configured')
  }

  const token = new AccessToken(apiKey, apiSecret, {
    identity: participantIdentity,
  })

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: options?.canPublish ?? true,
    canSubscribe: options?.canSubscribe ?? true,
  })

  if (options?.metadata) {
    token.metadata = options.metadata
  }

  return await token.toJwt()
}

/**
 * Get room service client for managing rooms
 */
export function getRoomService(): RoomServiceClient | null {
  if (!apiKey || !apiSecret || !livekitUrl) {
    return null
  }

  return new RoomServiceClient(livekitUrl, apiKey, apiSecret)
}

/**
 * Create a new room
 */
export async function createRoom(
  roomName: string,
  options?: {
    emptyTimeout?: number
    maxParticipants?: number
  },
): Promise<void> {
  const roomService = getRoomService()
  if (!roomService) {
    throw new Error('LiveKit not configured')
  }

  await roomService.createRoom({
    name: roomName,
    emptyTimeout: options?.emptyTimeout ?? 300, // 5 minutes
    maxParticipants: options?.maxParticipants ?? 10,
  })
}

/**
 * Delete a room
 */
export async function deleteRoom(roomName: string): Promise<void> {
  const roomService = getRoomService()
  if (!roomService) {
    throw new Error('LiveKit not configured')
  }

  await roomService.deleteRoom(roomName)
}

/**
 * List active rooms
 */
export async function listRooms() {
  const roomService = getRoomService()
  if (!roomService) {
    return []
  }

  return await roomService.listRooms()
}
