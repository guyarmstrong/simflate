// First: an AI's own window keeps its storage apart from Guy's (windowScope.ts).
// The app is loaded only after that (s53: in the installer build the state code
// sat in its own file that ran first, so an AI window read Guy's autosave).
import './windowScope';
void import('./boot');
