// Keep the helper sheet from closing while an import save is in flight, and
// always release the close lock if persistence succeeds or rejects.
export async function withHelperWriteLock(lock, work) {
  lock.current = true;
  try {
    return await work();
  } finally {
    lock.current = false;
  }
}
