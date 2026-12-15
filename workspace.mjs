import { readFile, rename, writeFile } from 'node:fs/promises';
import { mergeHistory } from './history.mjs';

export async function openWorkspace(file) {
  let state = { chats: [], layouts: {} };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.chats) && parsed.layouts) state = parsed;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let pending = Promise.resolve();

  function update(patch) {
    const task = pending.then(async () => {
      const next = { ...state };
      if (patch.chat) {
        const chat = patch.chat;
        if (typeof chat.id !== 'string' || !Number.isFinite(chat.updated) || typeof chat.title !== 'string' ||
            !Array.isArray(chat.turns) || !chat.turns.every((turn) => turn && typeof turn.id === 'string' &&
              Number.isFinite(turn.created) && Number.isFinite(turn.updated) && Array.isArray(turn.answers))) {
          throw new Error('Conversa inválida.');
        }
        next.chats = mergeHistory(state.chats, [chat]);
      }
      if (patch.layout) {
        if (!['browser', 'desktop'].includes(patch.surface) || !Array.isArray(patch.layout.panels)) {
          throw new Error('Layout inválido.');
        }
        next.layouts = { ...state.layouts, [patch.surface]: patch.layout };
      }
      const temp = file + '.tmp';
      await writeFile(temp, JSON.stringify(next), 'utf8');
      await rename(temp, file);
      state = next;
    });
    pending = task.catch(() => {});
    return task;
  }

  return { read: () => state, update };
}
