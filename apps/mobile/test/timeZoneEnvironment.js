/* global require:readonly, module:writable, process:readonly */
// A test environment that can switch the process's time zone from a test:
// Node reads process.env.TZ in the outer realm, which Jest's sandboxed process
// clone does not update. Widget snapshots depend on the phone's local day, so
// the time zone tests need this.
const NodeEnvironment = require('jest-environment-node').TestEnvironment;

class TimeZoneEnvironment extends NodeEnvironment {
  constructor(config, context) {
    super(config, context);
    this.global.setTimeZone = (tz) => {
      const previous = process.env.TZ;
      if (tz === null) delete process.env.TZ;
      else process.env.TZ = tz;
      return previous;
    };
  }
}

module.exports = TimeZoneEnvironment;
