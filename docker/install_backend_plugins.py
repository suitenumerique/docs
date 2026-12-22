"""Install backend plugin requirements supplied one per line."""

import os
import subprocess

requirements = [
    line.strip()
    for line in os.environ.get("DOCS_BACKEND_PLUGINS", "").splitlines()
    if line.strip()
]
if requirements:
    # The explicit executable and option boundary keep requirements as arguments.
    subprocess.run(  # noqa: S603
        ["/bin/uv", "pip", "install", "--", *requirements], check=True
    )
