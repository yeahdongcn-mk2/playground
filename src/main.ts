import './styles/app.css';
import { App } from './app/app';
import { readPwaUpdatePromptEnvironment, registerPwa } from './app/pwa';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app root element');
}

const app = new App(root);
app.start();

// The offline cache is an enhancement: never await it and never let a slow or
// failing registration block the first screen. `registerPwa` absorbs failures.
// Once a registration yields an update controller, the shell shows the
// non-blocking update prompt; development resolves to `null` and shows nothing.
void registerPwa().then((update) => {
  if (update !== null) {
    app.attachPwaUpdatePrompt(update, readPwaUpdatePromptEnvironment());
  }
});
