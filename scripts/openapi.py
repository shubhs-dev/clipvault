"""Write clipvault's OpenAPI description (what /openapi.json serves) to a file, without a
running server: the React page's `pnpm run api` generates its typed client from it.

    uv run python scripts/openapi.py OUT.json

`create_app` only reads the server's manager and library when a request arrives, so building
the app around an empty stand-in is enough to describe every route.
"""

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import cast

from clipvault.server import ClipvaultServer, create_app

if len(sys.argv) != 2:
    sys.exit(__doc__)
app = create_app(cast(ClipvaultServer, SimpleNamespace(manager=None, library=None)))
out = Path(sys.argv[1])
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(app.openapi(), indent=2) + "\n", encoding="utf-8")
