import { Room, RoomEvent, Track, Participant } from 'livekit-client'
import { voiceApi } from './api'

const LIVEKIT_URL = import.meta.env.VITE_LIVEKIT_URL

// Check if LiveKit is configured (silently - for future use)
export const LIVEKIT_ENABLED = !!(
  LIVEKIT_URL && !LIVEKIT_URL.includes('your-project')
)

/**
 * Create a new LiveKit room connection
 */
export async function createVoiceRoom(
  agentId: string,
  participantName: string,
): Promise<{ room: Room; token: string }> {
  // Generate a unique room name
  const roomName = `agent_${agentId}_${Date.now()}`

  // Get token from server
  const { token } = await voiceApi.getToken(roomName, participantName)

  // Create room instance
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
  })

  return { room, token }
}

/**
 * Connect to a LiveKit room
 */
export async function connectToRoom(room: Room, token: string): Promise<void> {
  if (!LIVEKIT_URL) {
    throw new Error('LiveKit URL not configured')
  }

  await room.connect(LIVEKIT_URL, token, {
    autoSubscribe: true,
  })
}

/**
 * Set up room event handlers
 */
export function setupRoomEvents(
  room: Room,
  handlers: {
    onConnected?: () => void
    onDisconnected?: () => void
    onParticipantConnected?: (participant: Participant) => void
    onParticipantDisconnected?: (participant: Participant) => void
    onTrackSubscribed?: (track: Track, participant: Participant) => void
    onTrackUnsubscribed?: (track: Track, participant: Participant) => void
    onError?: (error: Error) => void
  },
): () => void {
  const {
    onConnected,
    onDisconnected,
    onParticipantConnected,
    onParticipantDisconnected,
    onTrackSubscribed,
    onTrackUnsubscribed,
    onError,
  } = handlers

  if (onConnected) {
    room.on(RoomEvent.Connected, onConnected)
  }

  if (onDisconnected) {
    room.on(RoomEvent.Disconnected, onDisconnected)
  }

  if (onParticipantConnected) {
    room.on(RoomEvent.ParticipantConnected, onParticipantConnected)
  }

  if (onParticipantDisconnected) {
    room.on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected)
  }

  if (onTrackSubscribed) {
    room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      onTrackSubscribed(track, participant)
    })
  }

  if (onTrackUnsubscribed) {
    room.on(RoomEvent.TrackUnsubscribed, (track, _publication, participant) => {
      onTrackUnsubscribed(track, participant)
    })
  }

  if (onError) {
    room.on(RoomEvent.MediaDevicesError, onError)
  }

  // Return cleanup function
  return () => {
    room.removeAllListeners()
  }
}

/**
 * Enable local audio track
 */
export async function enableMicrophone(room: Room): Promise<void> {
  await room.localParticipant.setMicrophoneEnabled(true)
}

/**
 * Disable local audio track
 */
export async function disableMicrophone(room: Room): Promise<void> {
  await room.localParticipant.setMicrophoneEnabled(false)
}

/**
 * Disconnect from room
 */
export function disconnectRoom(room: Room): void {
  room.disconnect()
}
