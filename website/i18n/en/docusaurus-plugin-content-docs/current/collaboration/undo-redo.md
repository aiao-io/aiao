# Undo/Redo design

## Overview

Undo/Redo builds on the `AiaoRxChange` change log: the `inversePatch` and `patch` fields record the inverse and forward operations of every change, which powers undo and redo.

:::info Plugin dependency
Undo/Redo comes from [@aiao/rx-plugin-history](../plugins/rx-plugin-history/README.md), not core — without it, `rx.versionManager` does not exist. See the plugin manual for installation and usage.
:::

:::info Development status
The core logic is implemented in `VersionManager` and `HistoryManager`.
:::

## Core principles

This section describes the four core design principles of Undo/Redo, which ensure correctness, consistency, and predictability.

### 1. Time boundary

**Only data changes made after Aiao initialization can be undone.**

- Historical data from before Aiao initialization has no change records, so it cannot be tracked or restored
- The system records the Aiao initialization time as the starting boundary for undo/redo
- This guarantees every undoable operation has a complete change log behind it
- Pushed changes cannot be undone either, accepted or rejected. After a rejected push, the step that brings the local row back to the remote values cannot be undone and does not appear in the operation history

### 2. Transaction integrity

**All operations in a transaction must undo/redo as a whole.**

- The `transactionId` field identifies multiple changes belonging to the same transaction
- Undo: all changes in the transaction must be undone together, keeping data consistent
- Redo: all changes must be restored in their original order, avoiding state corruption

### 3. A redone change must be pushable

**A change that a push has already passed cannot be redone.**

- Redo keeps the change's original number, and a push only looks at changes after the position it last reached. A change that was passed and then redone would stay on this device only, and would not count as pending
- In that case `redo()` writes nothing, and `redoBarrier$` gives the reason (`{ reason: 'passed_by_push' }`). To change it back, make the change again
- While another tab is pushing and has not received the result, the redo is not blocked: it completes, the change still counts as pending, and the next push sends it
- When a push has accepted or rejected changes, the redo history is cleared and no reason is given. This is what an ordinary push does. The reason above appears when the redo history was not cleared, for example when the pushed changes cancel each other out and there is nothing to send

### 4. State markers

**The `revertChangeId` and `revertChangedAt` fields track a change's undo state.**

Combined, the two fields distinguish three states:

#### State matrix

| `revertChangeId` | `revertChangedAt` | State                           | Effective   |
| ---------------- | ----------------- | ------------------------------- | ----------- |
| `null`           | `null`            | Normal, never undone            | ✅ active   |
| **non-null**     | **non-null**      | **Undone, currently inactive**  | ❌ inactive |
| **null**         | **non-null**      | **Restored, was undone before** | ✅ active   |

#### Field roles

**`revertChangeId` (undo marker)**

- `null`: the change is currently active
- non-`null`: the change is undone, inactive
- On undo: set to `current sequence value + 1` (a reserved sequence number)
- On redo: cleared to `null` (active again)

**`revertChangedAt` (audit timestamp)**

- `null`: never undone
- non-`null`: the time it was first undone
- Set on undo, **kept** on redo (audit history)
- Lets you query all changes that have ever been undone
