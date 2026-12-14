/** Whether the first prompt of the session has gone out (hides the boot banner). */
export type NightSessionBooted = boolean

declare module 'claude-code' {
  interface PluginState {
    'night-session': { booted: NightSessionBooted }
  }
}
