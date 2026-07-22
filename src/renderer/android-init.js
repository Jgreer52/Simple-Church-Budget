// Android platform bootstrap.
// Sets window.__androidApiReady to a Promise that boot() awaits
// before checking for window.api.  This file must appear before
// app.js in android.html so the Promise exists when boot() runs.
import { initialize } from '../android/api.js'

window.__androidApiReady = initialize()
