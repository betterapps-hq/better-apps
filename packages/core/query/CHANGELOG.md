# Change Log - @better-apps/query

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.29.1

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Bump better-apps to v0.29.1

## 0.29.0

Sat, 02 Jan 2027 08:34:38 GMT

### Minor changes

- Adds perSession and updatePages for shared workflow state and paginated edits. A projected view can now publish an
  optimistic preview and cancel the write if the viewer resets. (ajcraswell@gmail.com)
- Bump better-apps to v0.29.0

## 0.28.0

Sat, 02 Jan 2027 05:59:18 GMT

### Minor changes

- Use createRepository().endpoints() for queries, batched reads, pagination, mutations and commands. The standalone
  pages, mutation and command helpers are now internal. Reload supports infinite queries. (ajcraswell@gmail.com)
- Bump better-apps to v0.28.0

## 0.27.0

Sat, 02 Jan 2027 02:23:04 GMT

### Minor changes

- Share typed TanStack Query operations between feature repositories, server loaders and browser clients.
  (ajcraswell@gmail.com)
- Bump better-apps to v0.27.0
