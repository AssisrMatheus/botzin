// spec: docs/specs/release/offline.md#the-page
import { offlineClient } from './browser.ts';

// Register while the page loads so the browser can offer installation.
void offlineClient().start();
