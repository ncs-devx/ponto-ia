export function mergeHistory(previous, incoming) {
  const result = new Map(previous.map((chat) => [chat.id, chat]));
  for (const chat of incoming) {
    const existing = result.get(chat.id);
    if (!existing) {
      result.set(chat.id, chat);
      continue;
    }
    const turns = new Map(existing.turns.map((turn) => [turn.id, turn]));
    for (const turn of chat.turns) {
      if (!turns.has(turn.id) || turn.updated >= turns.get(turn.id).updated) turns.set(turn.id, turn);
    }
    const [older, newer] = chat.updated >= existing.updated ? [existing, chat] : [chat, existing];
    result.set(chat.id, {
      ...newer,
      sessions: { ...older.sessions, ...newer.sessions },
      turns: [...turns.values()].sort((a, b) => a.created - b.created),
    });
  }
  return [...result.values()].sort((a, b) => b.updated - a.updated);
}
