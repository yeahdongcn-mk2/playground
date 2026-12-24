import { defineGamepadMobileCases } from './gamepad-cases';

/**
 * The `mobile-webkit` entry point for the shared gamepad phone cases. The body
 * is the shared module, so Chromium and WebKit cannot drift apart.
 */
defineGamepadMobileCases();
