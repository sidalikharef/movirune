"""Flag newly observed dependency licenses for review."""
import json
import sys

allowed = {"MIT", "Apache-2.0", "LGPL-3.0-or-later", "BlueOak-1.0.0",
           "Apache-2.0 OR MIT", "Python-2.0", "CC-BY-4.0", "ISC",
           "BSD-2-Clause", "BSD-3-Clause", "MPL-2.0", "CC0-1.0", "OFL-1.1"}
with open(sys.argv[1]) as inventory:
    unknown = set(json.load(inventory)) - allowed
if unknown:
    sys.exit(f"Review licenses: {sorted(unknown)}")
