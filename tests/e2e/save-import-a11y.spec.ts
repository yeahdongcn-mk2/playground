import { test } from '@playwright/test';
import { defineSaveImportA11yCases } from './save-import-a11y-helpers';

/**
 * Desktop Chromium entry for the save-import accessibility cases.
 *
 * The assertions live in `save-import-a11y-helpers.ts`; this file only pins the
 * documented 1440x1000 desktop viewport and wires the shared cases in. The
 * Chromium phone entry `save-import-a11y.mobile.spec.ts` calls the same
 * function instead of copying an assertion.
 */
test.use({ viewport: { width: 1440, height: 1000 } });

defineSaveImportA11yCases();
