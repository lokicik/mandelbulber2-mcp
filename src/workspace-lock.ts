const tails = new Map<string, Promise<void>>();

export async function withWorkspaceLock<T>(workspaceId: string, body: () => Promise<T>): Promise<T> {
  const previous = tails.get(workspaceId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  tails.set(workspaceId, current);
  await previous;
  try {
    return await body();
  } finally {
    release();
    if (tails.get(workspaceId) === current) tails.delete(workspaceId);
  }
}
