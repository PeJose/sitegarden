import { Activity } from '../ui/Activity'
import { Deploys } from '../ui/Deploys'
import { Panel } from '../ui/Panels'
import { TileLayer } from '../map/TileLayer'
import { Edges } from '../map/Edges'
import { Flows } from '../map/Flows'
import { Labels, Live } from '../map/WorldLayer'
import { registry } from './registry'

// The first-party map layers and side-panel tabs, in the order they have always stacked.
registry.add({ id: 'layer:garden:tiles', slot: 'map', input: 'layers', order: 10, render: ({ world, scheme, size }) => <TileLayer world={world} scheme={scheme} size={size} /> })
registry.add({ id: 'layer:garden:live', slot: 'map', input: 'layers', order: 20, render: ({ world, scheme }) => <Live world={world} scheme={scheme} /> })
registry.add({ id: 'layer:garden:edges', slot: 'map', input: 'layers', order: 25, render: ({ world }) => <Edges world={world} /> })
registry.add({ id: 'layer:garden:labels', slot: 'map', input: 'layers', order: 30, render: ({ world }) => <Labels world={world} /> })
registry.add({ id: 'layer:garden:flows', slot: 'map', input: 'layers', order: 40, render: ({ world }) => <Flows world={world} /> })
for (const [kind, title, order] of [['inventory', 'All services', 10], ['links', 'All links', 20]] as const) {
  registry.add({ id: `tab:essentials:${kind}`, slot: 'sidepanel', input: 'tabs', order, title, render: ({ onClose, onPick }) => <Panel kind={kind} onClose={onClose} onPick={onPick} /> })
}
registry.add({ id: 'tab:essentials:deploys', slot: 'sidepanel', input: 'tabs', order: 40, title: 'Deploys', render: ({ onClose, onPick }) => <Deploys onClose={onClose} onPick={onPick} /> })
registry.add({ id: 'tab:essentials:activity', slot: 'sidepanel', input: 'tabs', order: 50, title: 'Activity', render: ({ onClose, onPick }) => <Activity onClose={onClose} onPick={onPick} /> })
