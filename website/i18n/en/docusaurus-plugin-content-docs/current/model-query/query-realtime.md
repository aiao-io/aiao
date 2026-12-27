# Reactive queries

Subscribe once to receive the current result and subsequent changes. For example, an open-task counter can stay subscribed while a view is mounted. The query uses the `Todo` from [Getting Started](/getting-started/README.md).

```ts
const openCount$ = Todo.count({
  where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
});

const subscription = openCount$.subscribe(count => console.log('Open tasks:', count));
// When the view closes:
subscription.unsubscribe();
```

When a local write succeeds, Aiao processes the create, update, or remove event. For a simple count it can often adjust the total in memory. For a filtered page it may need to query the adapter again to determine which rows belong on that page. Leave result maintenance to Aiao.

Writes from other tabs are forwarded as the same events. Forwarding happens shortly after the commit, so a tab can be closed, reloaded, or crash before its last writes are announced. When a tab leaves, the remaining tabs therefore reread all their live queries and receive `PEER_LEFT_EVENT`. If you maintain state from entity events yourself, read it again when that event arrives. This requires Web Locks (HTTPS or localhost).

If this reread fails because the device is offline or an encrypted database is locked, the query keeps its current result, reports no error, and catches up on the next update. QueryCache lists read only the local copy and do not contact the remote; `count` still asks the remote.

Some storage keeps a separate in-memory copy in each tab and cannot read rows written by other tabs: PGlite with `idb://` (the default) or memory storage, and the in-memory databases of the SQLite adapters when they do not use a SharedWorker. With these, Aiao does not reread and does not dispatch the event, so writes a tab never announced before closing appear only after a reload. A custom adapter is assumed to be unable to read them; if yours can, override `seesPeerCommits` to return `true`.

The cost is one full requery each time: every remaining tab rereads each query it is subscribed to, whether or not the departing tab wrote anything. Tabs that leave within 100 milliseconds of each other count as one departure, so closing many tabs at once rereads the queries only once.

Tree and graph queries also depend on relationships. Moving a tree node can change both its ancestor chain and descendant counts. Adding a graph edge can change which nodes are reachable or which path is shortest. A structural change can therefore require a fresh query even when the displayed node properties stay the same.

Use `firstValueFrom` when you only need the current result. For ongoing UI updates, the Angular, React, and Vue bindings manage the subscription with the view lifecycle. See [Querying entities](/model-query/README.md) and [Framework integration](/frameworks/README.md).
