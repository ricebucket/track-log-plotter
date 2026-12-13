import { render } from 'preact';
import './styles.css';
import { App } from './ui/App';
import { MapView } from './map/MapView';

// Preact's debug warnings and DevTools support, in development only.
if (import.meta.env.DEV) await import('preact/debug');

render(<App Map={MapView} />, document.getElementById('app')!);
