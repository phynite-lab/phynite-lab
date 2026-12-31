// QuickJS releases predating ES2022 need this before dependencies initialize.
// Keep the fallback inside the compiler VM, outside the browser application.
if (!Object.hasOwn) {
  Object.defineProperty(Object, 'hasOwn', {
    value: (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key),
    configurable: true, writable: true,
  });
}
