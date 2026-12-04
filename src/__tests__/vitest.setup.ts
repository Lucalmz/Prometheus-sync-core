import { beforeEach } from 'vitest'
import { resetSyncNamespaceConfig } from '../sync/namespaceConfig'
import { resetSyncHostAdapters } from '../sync/adapters'
import { setDiagnosticsAppName, setDiagnosticsEnabled } from '../utils/logger'

beforeEach(() => {
  resetSyncNamespaceConfig()
  resetSyncHostAdapters()
  setDiagnosticsEnabled(false)
  setDiagnosticsAppName('PrometheusSync')
})
