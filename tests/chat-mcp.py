"""Called only by chat-api.js against its local fixture in isolated.sh."""
import asyncio
import os
from pathlib import Path

from mcp import Client, StdioServerParameters


async def test():
    home = Path.home()
    runtime = os.environ["XDG_RUNTIME_DIR"]
    if os.environ.get("WAYLAND_DISPLAY") != "teams-paste-test" or runtime != str(home / "run"):
        raise RuntimeError("Run via tests/isolated.sh")
    client = StdioServerParameters(command=str(Path(__file__).parent.parent / "bin/teams-chat"),
                                   args=["mcp"], env={"HOME": str(home), "XDG_RUNTIME_DIR": runtime})
    chat_id = "19:tc-one@thread.v2"
    async with Client(client, mode="auto") as session:
        tools = {t.name: t for t in (await session.list_tools()).tools}
        assert set(tools) == {"teams_chat_status", "teams_list_chats", "teams_draft_message", "teams_send_message"}
        assert tools["teams_send_message"].annotations.destructive_hint
        assert tools["teams_list_chats"].annotations.read_only_hint
        status = await session.call_tool("teams_chat_status", {})
        assert status.structured_content["mode"] == "send"
        chats = await session.call_tool("teams_list_chats", {"query": "alpha"})
        assert chats.structured_content["chats"] == [{"chat_id": chat_id, "title": "Alpha", "open": True}]
        assert "Private preview" not in str(chats)
        first = await session.call_tool("teams_draft_message", {"chat_id": chat_id, "text": "MCP"})
        assert first.structured_content["status"] == "drafted"
        previous = first.structured_content["draft_id"]
        second = await session.call_tool("teams_draft_message", {
            "chat_id": chat_id, "text": "MCP revised", "replace_draft_id": previous})
        draft = second.structured_content["draft_id"]
        result = await session.call_tool("teams_send_message", {"chat_id": chat_id, "draft_id": previous})
        assert result.is_error and result.structured_content["error"] == "draft_changed"
        result = await session.call_tool("teams_send_message", {"chat_id": chat_id, "text": "bad", "draft_id": draft})
        assert result.is_error
        result = await session.call_tool("teams_send_message", {"chat_id": chat_id, "draft_id": draft})
        assert not result.is_error and result.structured_content["status"] == "submitted"
    async with Client(client, mode="legacy") as session:
        assert len((await session.list_tools()).tools) == 4
        direct = await session.call_tool("teams_send_message", {"chat_id": chat_id, "text": "Direct MCP"})
        assert direct.structured_content["status"] == "submitted"
    print("OK – MCP discovery, stdio, both protocol generations, scoped chat list, drafts and explicit send")


if __name__ == "__main__":
    asyncio.run(test())
