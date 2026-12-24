export const IPC = {
  // invoke
  appInfo: 'app:info',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  vaultOpenFolder: 'vault:open-folder',
  vaultChooseLocation: 'vault:choose-location',
  ropeHide: 'rope:hide',
  ropeState: 'rope:state',
  overlayState: 'overlay:state',
  ropeSetMouse: 'rope:set-mouse',
  ropeActivity: 'rope:activity',
  ropeTriggerSummon: 'rope:trigger-summon',
  overlayCollapse: 'overlay:collapse',
  overlaySetCompact: 'overlay:set-compact',
  itemsPickPaths: 'items:pick-paths',
  itemsList: 'items:list',
  itemsSearch: 'items:search',
  itemsIngest: 'items:ingest',
  itemsOpen: 'items:open',
  itemsRestore: 'items:restore',
  itemsChangeCategory: 'items:change-category',
  itemsUpdateTags: 'items:update-tags',
  itemsTrash: 'items:trash',
  itemsReveal: 'items:reveal',
  recoveryGet: 'recovery:get',
  itemGet: 'item:get',
  // events main -> renderer
  evtItemsChanged: 'evt:items-changed',
  evtIngestProgress: 'evt:ingest-progress',
  evtIngestResult: 'evt:ingest-result',
  evtOverlayShown: 'evt:overlay-shown',
  evtOverlayHidden: 'evt:overlay-hidden',
  evtRopeReset: 'evt:rope-reset',
  evtSettingsChanged: 'evt:settings-changed',
  evtToast: 'evt:toast'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
