import { defineSaveImportA11yCases } from './save-import-a11y-helpers';

/**
 * Chromium phone entry for the save-import accessibility cases.
 *
 * The `mobile` project already supplies the Pixel 7 viewport and touch flags;
 * this file only wires the shared module in, so the desktop and phone projects
 * cannot drift into separately maintained copies of the focus / inert / route
 * assertions.
 */
defineSaveImportA11yCases();
