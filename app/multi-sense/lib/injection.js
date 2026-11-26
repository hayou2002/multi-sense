import { SENSE_START } from "./core.js";

export const SENSE_ANCHOR_RE = /【多维感知·现实快照】[\s\S]*?【\/多维感知·现实快照】/g;

export function isUserRole(role) {
  return ["user", "human", "speaker", "customer"].includes(String(role || "").toLowerCase());
}

export function messageText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block;
        return block && typeof block.text === "string" ? block.text : "";
      })
      .join("\n");
  }
  return "";
}

export function countUserMessages(messages) {
  return messages.filter((message) => message && isUserRole(message.role)).length;
}

export function lastUserIndex(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] && isUserRole(messages[index].role)) return index;
  }
  return -1;
}

function stripAnchor(content) {
  if (typeof content === "string") return content.replace(SENSE_ANCHOR_RE, "");
  if (!Array.isArray(content)) return content;
  return content
    .map((block) => {
      if (typeof block === "string") return block.replace(SENSE_ANCHOR_RE, "");
      if (block && typeof block.text === "string") return { ...block, text: block.text.replace(SENSE_ANCHOR_RE, "") };
      return block;
    })
    .filter((block) => {
      if (typeof block === "string") return block.length > 0;
      return !(block && block.type === "text" && block.text === "");
    });
}

export function cleanSenseAnchors(messages) {
  let changed = false;
  const next = messages.map((message) => {
    if (!message || typeof message !== "object") return message;
    if (!messageText(message.content).includes(SENSE_START)) return message;
    changed = true;
    return { ...message, content: stripAnchor(message.content) };
  });
  return { messages: next, changed };
}

export function appendSenseSnapshot(messages, snapshot) {
  const index = lastUserIndex(messages);
  if (index < 0) return { messages, injected: false };
  const message = messages[index];
  let content;
  if (typeof message.content === "string") {
    content = `${message.content}${message.content ? "\n" : ""}${snapshot}`;
  } else if (Array.isArray(message.content)) {
    const blocks = message.content.slice();
    let textIndex = -1;
    for (let position = blocks.length - 1; position >= 0; position -= 1) {
      if (blocks[position]?.type === "text" && typeof blocks[position].text === "string") {
        textIndex = position;
        break;
      }
    }
    if (textIndex >= 0) {
      const block = blocks[textIndex];
      blocks[textIndex] = { ...block, text: `${block.text}${block.text ? "\n" : ""}${snapshot}` };
    } else {
      blocks.push({ type: "text", text: snapshot });
    }
    content = blocks;
  } else {
    content = snapshot;
  }
  const next = messages.slice();
  next[index] = { ...message, content };
  return { messages: next, injected: true };
}

export function applySenseSnapshot(messages, snapshot) {
  const cleaned = cleanSenseAnchors(messages);
  const appended = appendSenseSnapshot(cleaned.messages, snapshot);
  return {
    messages: appended.messages,
    changed: cleaned.changed || appended.injected,
    injected: appended.injected,
  };
}
