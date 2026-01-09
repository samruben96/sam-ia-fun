"""
IA Near Me Voice Agent
LiveKit-powered voice assistant for insurance agents
"""

import asyncio
import logging
from dotenv import load_dotenv

from livekit.agents import AutoSubscribe, JobContext, llm, WorkerOptions, cli
from livekit.agents.voice_assistant import VoiceAssistant
from livekit.plugins import deepgram, silero, anthropic, elevenlabs

from prompts import get_system_prompt

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ia-near-me-agent")


async def get_agent_context(room_name: str) -> dict:
    """
    Fetch agent context from database based on room metadata.
    Room name format: agent_{agent_id}_{session_id}
    """
    # TODO: Fetch from Supabase
    # - Agent profile and custom instructions
    # - Agency context
    # - Relevant documents for RAG
    return {
        "agent_name": "Insurance Assistant",
        "agency_name": "IA Near Me",
        "custom_instructions": "",
    }


async def entrypoint(ctx: JobContext):
    """Main entry point for the voice agent."""

    logger.info(f"Connecting to room: {ctx.room.name}")
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)

    # Get agent context from database
    agent_context = await get_agent_context(ctx.room.name)

    # Build system prompt with context
    system_prompt = get_system_prompt(
        agent_name=agent_context.get("agent_name", "Assistant"),
        agency_name=agent_context.get("agency_name", "IA Near Me"),
        custom_instructions=agent_context.get("custom_instructions", ""),
    )

    # Initialize chat context
    initial_ctx = llm.ChatContext()
    initial_ctx.append(role="system", text=system_prompt)

    # Create voice assistant
    assistant = VoiceAssistant(
        vad=silero.VAD.load(),
        stt=deepgram.STT(),
        llm=anthropic.LLM(model="claude-sonnet-4-20250514"),
        tts=elevenlabs.TTS(),
        chat_ctx=initial_ctx,
    )

    # Start the assistant
    assistant.start(ctx.room)

    # Initial greeting
    await assistant.say(
        f"Hello! Thank you for calling {agent_context.get('agency_name', 'IA Near Me')}. "
        "How can I help you today?"
    )

    # Keep the agent running
    await asyncio.sleep(float("inf"))


if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))
