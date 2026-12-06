const userLocks = new Map<string, Promise<void>>();

/**
 * Per-user async mutex serializing credit mutations, bonus claims, referral claims,
 * and payout receipt verifications so concurrent requests cannot double-spend or double-credit.
 */
export async function withUserCreditLock<T>(
  userId: string,
  fn: () => Promise<T>
): Promise<T> {
  const key = (userId || '').trim() || '__anonymous__';
  const previous = userLocks.get(key) ?? Promise.resolve();

  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });

  const chained = previous.then(
    () => current,
    () => current
  );
  userLocks.set(key, chained);

  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(key) === chained) {
      userLocks.delete(key);
    }
  }
}
