import subprocess,time,sys,webbrowser,json
from pathlib import Path
import urllib.request

base='http://127.0.0.1:8765/'
root=Path(__file__).resolve().parent
def ready():
    try:
        local=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with local.open(base+'api/jobs',timeout=1) as r:
            return 'demo' in json.load(r)
    except Exception:
        return False

if not ready():
    (root/'data').mkdir(exist_ok=True)
    with open(root/'data/service.log','a',encoding='utf8') as log:
        p=subprocess.Popen([sys.executable,'app.py'],cwd=root,stdin=subprocess.DEVNULL,
            stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW if sys.platform=='win32' else 0)
    for i in range(90):
        time.sleep(.5)
        if ready():break
        if p.poll() is not None:break
if not ready():sys.exit('Cannot start service. Check data/service.log')
print(base)
if '--check' not in sys.argv:webbrowser.open(base)
