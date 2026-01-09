"""
Function calling tools for the voice agent.
These allow the AI to perform actions during calls.
"""

from typing import Annotated
from livekit.agents import llm


class AgentTools(llm.FunctionContext):
    """Tools available to the voice agent during calls."""

    @llm.ai_callable()
    async def schedule_callback(
        self,
        caller_name: Annotated[str, llm.TypeInfo(description="Name of the caller")],
        phone_number: Annotated[str, llm.TypeInfo(description="Phone number to call back")],
        preferred_time: Annotated[str, llm.TypeInfo(description="Preferred callback time")],
        reason: Annotated[str, llm.TypeInfo(description="Reason for the callback")],
    ) -> str:
        """Schedule a callback with a human agent."""
        # TODO: Store callback request in database
        # TODO: Send notification to agent
        return f"I've scheduled a callback for {caller_name} at {preferred_time}. An agent will call {phone_number} to discuss {reason}."

    @llm.ai_callable()
    async def transfer_to_agent(
        self,
        reason: Annotated[str, llm.TypeInfo(description="Reason for transfer")],
    ) -> str:
        """Transfer the call to a human agent."""
        # TODO: Implement SIP transfer
        return "I'm transferring you to a licensed agent now. Please hold for a moment."

    @llm.ai_callable()
    async def lookup_agency_info(
        self,
        info_type: Annotated[str, llm.TypeInfo(description="Type of info: hours, address, phone, email")],
    ) -> str:
        """Look up agency information."""
        # TODO: Fetch from database
        info_map = {
            "hours": "Our office is open Monday through Friday, 9 AM to 5 PM.",
            "address": "Please visit our website for our office location.",
            "phone": "You can reach us at the number you called.",
            "email": "You can email us through our website's contact form.",
        }
        return info_map.get(info_type, "I don't have that information available.")

    @llm.ai_callable()
    async def end_call(
        self,
        summary: Annotated[str, llm.TypeInfo(description="Brief summary of the call")],
    ) -> str:
        """End the call with a summary."""
        # TODO: Store call summary in database
        return "Thank you for calling. Have a great day!"
