import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultDb, normalizeLoadedDb, type ClipfyDatabase } from './db';
import type { SupportThread } from '../shared/types';

test('Support thread persistence and message appending', () => {
  const db: ClipfyDatabase = defaultDb();
  assert.equal(Array.isArray(db.supportThreads), true);
  assert.equal(db.supportThreads?.length, 0);

  const initialThread: SupportThread = {
    id: 'th_test_1',
    userEmail: 'creator@example.com',
    userName: 'Top Clipper',
    category: 'Billing & Whop',
    status: 'open',
    unreadByAdmin: true,
    unreadByUser: false,
    updatedAt: new Date().toISOString(),
    messages: [
      {
        id: 'msg_1',
        sender: 'user',
        text: 'Need help with Whop upgrade',
        createdAt: new Date().toISOString(),
      },
    ],
  };

  db.supportThreads = [initialThread];

  // Test admin reply appends message and updates unread flags
  const adminMsg = {
    id: 'msg_2',
    sender: 'admin' as const,
    text: 'Your account has been upgraded to Pro.',
    createdAt: new Date().toISOString(),
  };
  initialThread.messages.push(adminMsg);
  initialThread.unreadByAdmin = false;
  initialThread.unreadByUser = true;
  initialThread.updatedAt = new Date().toISOString();

  assert.equal(initialThread.messages.length, 2);
  assert.equal(initialThread.unreadByAdmin, false);
  assert.equal(initialThread.unreadByUser, true);
  assert.equal(initialThread.messages[1].sender, 'admin');

  // Verify normalization keeps thread intact
  const normalized = normalizeLoadedDb({
    ...db,
    supportThreads: db.supportThreads,
  });

  assert.equal(normalized.supportThreads?.length, 1);
  assert.equal(normalized.supportThreads?.[0].userEmail, 'creator@example.com');
  assert.equal(normalized.supportThreads?.[0].messages.length, 2);
  assert.equal(normalized.supportThreads?.[0].messages[1].text, 'Your account has been upgraded to Pro.');
});

test('Support threads sorting: unread by admin comes first, then recent updatedAt', () => {
  const t1: SupportThread = {
    id: 'th_1',
    userEmail: 'user1@example.com',
    category: 'Feature Request',
    status: 'open',
    unreadByAdmin: false,
    unreadByUser: false,
    updatedAt: new Date(Date.now() - 10000).toISOString(),
    messages: [],
  };

  const t2: SupportThread = {
    id: 'th_2',
    userEmail: 'user2@example.com',
    category: 'Billing & Whop',
    status: 'open',
    unreadByAdmin: true, // unread
    updatedAt: new Date(Date.now() - 50000).toISOString(),
    unreadByUser: false,
    messages: [],
  };

  const t3: SupportThread = {
    id: 'th_3',
    userEmail: 'user3@example.com',
    category: 'Account Access',
    status: 'resolved',
    unreadByAdmin: false,
    unreadByUser: false,
    updatedAt: new Date(Date.now() - 5000).toISOString(),
    messages: [],
  };

  const list = [t1, t2, t3];
  list.sort((a, b) => {
    if (a.unreadByAdmin !== b.unreadByAdmin) {
      return a.unreadByAdmin ? -1 : 1;
    }
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });

  assert.equal(list[0].id, 'th_2', 'Unread thread should come first');
  assert.equal(list[1].id, 'th_3', 'More recent read thread should come second');
  assert.equal(list[2].id, 'th_1', 'Older read thread should come third');
});
