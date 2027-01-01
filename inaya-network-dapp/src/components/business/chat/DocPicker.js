"use client";

// src/components/business/chat/DocPicker.js
//
// Pick one of your existing Inaya documents to attach to a chat message as a reference (CHAT-013). The list only holds documents the signed-in
// person can already open (ui/PickDialog.js). Only the id, name and size travel in the message; the recipient still needs their own access to open it.

import PickDialog from "../ui/PickDialog";

export default function DocPicker({ orgId, onPick, onClose }) {
  return <PickDialog orgId={orgId} onClose={onClose} title="Attach an Inaya document" note="Only a reference is sent. The people in this chat still need their own access to open the file." onPick={(d) => onPick({ documentId: d.id, name: d.name, size: d.size || 0 })} />;
}
