// app/api/orgs/chat/backup/route.js -- a person's encrypted chat backup (ciphertext and a wrapped key only; see lib/chat/backup.js).
//   GET ?orgId                               -> { allowed, vault, chunks: [{ conversationId, index, rev }] }
//   GET ?orgId&conversationId&from           -> { chunks: [{ index, rev, data }], next, deleted }
//   POST { vault, replace }                  -> set up, change the passphrase, or start over
//   PUT { conversationId, index, baseRev, keyId, data } -> { rev }
//   DELETE                                   -> erase the backup
import { chatRoute } from "../_lib.js";
import * as backup from "../../../../../lib/chat/backup.js";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req, ctx) { return chatRoute(req, ctx, async ({ orgId, email, query }) => (query.conversationId ? backup.readChunks({ orgId, email, conversationId: query.conversationId, from: query.from }) : backup.getBackup({ orgId, email }))); }
export async function POST(req, ctx) { return chatRoute(req, ctx, async ({ orgId, email, body }) => backup.setBackup({ orgId, email, vault: body.vault, replace: body.replace === true })); }
export async function PUT(req, ctx) { return chatRoute(req, ctx, async ({ orgId, email, body }) => backup.putChunk({ orgId, email, conversationId: body.conversationId, index: body.index, baseRev: body.baseRev, keyId: body.keyId, data: body.data })); }
export async function DELETE(req, ctx) { return chatRoute(req, ctx, async ({ orgId, email }) => backup.removeBackup({ orgId, email })); }
