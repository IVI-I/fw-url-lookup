import { extractOnPageFromDocument } from '../onpage/extract.js';

// Executed on-demand via chrome.scripting.executeScript only when the Side Panel is open.
(() => extractOnPageFromDocument(document, window.location.href))();
