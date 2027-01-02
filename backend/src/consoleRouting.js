// Side-effect module — backend/server.js imports this FIRST among local
// modules so hosted warn rerouting is installed before any other module
// (rate limiters, SDKs) can emit import-time warnings. Node sends warnings
// to stderr, which Railway logs as error-level entries; in hosted mode they
// are rerouted to structured stdout warn events (see rerouteConsoleWarn).
// Desktop/local runs keep the default console behavior untouched.
import { isEnabledEnvValue } from '../../shared/envFlags.js'
import { rerouteConsoleWarn } from '../../api/_lib/traceContext.js'

if (isEnabledEnvValue(process.env.MOCKMATE_HOSTED)) rerouteConsoleWarn()
