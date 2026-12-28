"""Local test database only. Creates one disposable account, never prints its tokens."""
from http.client import HTTPConnection
import json, secrets, time
conn = HTTPConnection("127.0.0.1",18181,timeout=5)
headers = {"Content-Type":"application/json"}
def request(method,path,data=None):
    conn.request(method,"/v1/"+path,json.dumps(data) if data else None,headers)
    resp = conn.getresponse()
    assert resp.status == 200,resp.status
    return json.load(resp)
auth=request("POST","register",dict(email=secrets.token_hex(12)+"@example.org",password=secrets.token_hex(24)))
headers["Authorization"]="Bearer "+auth["access"]
profile=request("POST","profiles",dict(name="benchmark",avatar="orbit",maxAge=18))["id"]
base="profiles/"+profile+"/"
rev=0
times=[]
for i in range(220):
    start=time.perf_counter()
    if i%4==3:
        rev=request("POST",base+"sync",dict(changes=[dict(kind="progress",key=str(i),item="demo",base=rev,position=i,duration=300)]))["revisions"][0]
    else:
        request("GET",["me","profiles",base+"history"][i%4])
    if i>=20: times.append(1000*(time.perf_counter()-start))
request("POST","logout")
print("p50/p95 ms",sorted(times)[99],sorted(times)[189])
