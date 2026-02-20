/* global module, require, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports */
// brnr-mobile/metro.config.js
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
// Monorepo root is one level up (brnr/)
const workspaceRoot = path.resolve(projectRoot, "..");

const config = getDefaultConfig(projectRoot);

// Ensure Metro can resolve packages from the monorepo root (hoisted node_modules)
config.watchFolders = [workspaceRoot];

// Prefer monorepo node_modules first so Metro finds the right copies
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

// Helpful in some monorepo setups (symlinks/workspaces)
config.resolver.disableHierarchicalLookup = true;

module.exports = config;
