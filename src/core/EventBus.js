// Tiny pub/sub so modules can react to game events without importing each other.
// Events used by core (any module may listen):
//   'phone:pickup'   {playerId}          'phone:throw'   {playerId}
//   'phone:plug'     {outletId}          'phone:unplug'  {outletId}
//   'outlet:dead'    {outletId}          'player:caught' {playerId}
//   'player:revived' {playerId}          'player:shout'  {playerId, x, z}
//   'game:exitOpen'  {}                  'game:won' {}   'game:lost' {}
//   'game:restart'   {seed}             'enemy:killed'  {ids, type}  (host only)
class EventBus {
  constructor() { this.listeners = new Map(); }
  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(cb);
    return () => this.off(event, cb);
  }
  off(event, cb) { this.listeners.get(event)?.delete(cb); }
  emit(event, data) {
    this.listeners.get(event)?.forEach((cb) => {
      try { cb(data); } catch (e) { console.error(`EventBus [${event}]`, e); }
    });
  }
}

export const bus = new EventBus();
