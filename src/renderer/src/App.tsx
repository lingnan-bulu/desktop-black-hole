import RopeApp from './RopeApp'
import OverlayApp from './OverlayApp'

const params = new URLSearchParams(window.location.search)
const view = params.get('view') === 'rope' ? 'rope' : 'overlay'
document.documentElement.dataset.view = view

export default function App(): JSX.Element {
  return view === 'rope' ? <RopeApp /> : <OverlayApp />
}
