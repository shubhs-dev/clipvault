// openapi-typescript drives TypeScript's compiler API, which TypeScript 7.0 doesn't have. Give it
// TypeScript 6 of its own instead of the project's (a peer would resolve to the project's 7).
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'openapi-typescript') {
        delete pkg.peerDependencies?.typescript
        pkg.dependencies = { ...pkg.dependencies, typescript: '~6.0' }
      }
      return pkg
    },
  },
}
