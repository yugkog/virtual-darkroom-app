# F-4017 characteristic-curve extraction pipeline (600 dpi render, PIL/numpy)
# Stage 1: axis calibration from tick marks + column-cluster grouping (writes /tmp/raw.json)
from PIL import Image
import numpy as np, json
im = Image.open('/tmp/f4017_render/p8_600-8.png').convert('L')
dark = np.array(im) < 160
A=np.array([3.25399723e-03,-6.20690700e+00]); B=np.array([-2.60179511e-03,5.37530879e+00])
x0,x1,y0,y1=685,2208,535,2060
region=dark[y0:y1,x0:x1].copy()
mask=np.ones_like(region,bool)
def mr(X0,X1,Y0,Y1): mask[max(0,Y0-y0):Y1-y0, max(0,X0-x0):X1-x0]=False
mr(850,1490,930,1345); mr(680,2215,531,900)
region&=mask
col_clusters={}
for rx in range(region.shape[1]):
    col=np.where(region[:,rx])[0]
    if len(col)==0: continue
    out=[]; s=col[0]; p=col[0]
    for v in col[1:]:
        if v-p>6: out.append((s+p)/2); s=v
        p=v
    out.append((s+p)/2); col_clusters[rx+x0]=out

order=[12,10,8,6]
raw={t:[] for t in order}; diag=[]
for target in np.arange(-3.40,0.401,0.05):
    tc=(target-A[1])/A[0]
    pts=[]
    for c in col_clusters:
        if abs(c-tc)<=10: pts.extend(col_clusters[c])
    if not pts: diag.append((round(float(target),2),'no pts')); continue
    pts=np.sort(np.array(pts)); groups=[]; cur=[pts[0]]
    for v in pts[1:]:
        if v-cur[-1]>12: groups.append(cur); cur=[v]
        else: cur.append(v)
    groups.append(cur)
    groups=[g for g in groups if len(g)>=5]
    if len(groups)!=4:
        diag.append((round(float(target),2),f'groups={len(groups)} sizes={[len(g) for g in groups]}')); continue
    # check min separation between group medians
    meds=[float(np.median(g)) for g in groups]
    if min(np.diff(meds))<10:
        diag.append((round(float(target),2),f'sep<10 meds={[round(float(np.polyval(B,m+y0)),2) for m in meds]}')); continue
    for t,g in zip(order,groups):
        raw[t].append((round(float(target),2), round(float(np.polyval(B,float(np.median(g))+y0)),3)))
print("diag:",diag)
for t in order: print(t, len(raw[t]))
# sanity vs visual anchor readings
anchors={-2.0:{12:1.03,10:0.82,8:0.68,6:0.47},-1.0:{12:1.85,10:1.55,8:1.27,6:1.03},0.0:{12:2.50,10:2.18,8:1.88,6:1.55}}
json.dump({str(k):v for k,v in raw.items()}, open('/tmp/raw.json','w'))
for t in order:
    d={round(x,2):y for x,y in raw[t]}
    for lx,exp in anchors.items():
        near=[k for k in d if abs(k-lx)<0.03]
        if near: k=near[0]; print(f"t={t} logE={k} extracted={d[k]} visual~{exp[t]} diff={d[k]-exp[t]:+.3f}")

# Stage 2: local line-fit refinement + recovery of dash-gap samples (reads /tmp/raw.json)
from PIL import Image
import numpy as np, json
im = Image.open('/tmp/f4017_render/p8_600-8.png').convert('L')
dark = np.array(im) < 160
A=np.array([3.25399723e-03,-6.20690700e+00]); B=np.array([-2.60179511e-03,5.37530879e+00])
x0,y0=685,535
region=dark[535:2060,685:2208].copy()
mask=np.ones_like(region,bool)
def mr(X0,X1,Y0,Y1): mask[max(0,Y0-535):Y1-535, max(0,X0-685):X1-685]=False
mr(850,1490,930,1345); mr(680,2215,531,900)
region&=mask
col_clusters={}
for rx in range(region.shape[1]):
    col=np.where(region[:,rx])[0]
    if len(col)==0: continue
    out=[]; s=int(col[0]); p=int(col[0])
    for v in col[1:]:
        v=int(v)
        if v-p>6: out.append((s+p)/2); s=v
        p=v
    out.append((s+p)/2); col_clusters[rx+685]=out

raw={int(k):{round(x,2):y for x,y in v} for k,v in json.load(open('/tmp/raw.json')).items()}
order=[12,10,8,6]
def dens2y(d): return (d-B[1])/B[0]-535  # region row
def refine(target, t, pred_dens):
    tc=(target-A[1])/A[0]
    py=dens2y(pred_dens)
    pts=[]
    for dx in range(-16,17):
        c=int(round(tc))+dx
        if c in col_clusters:
            cand=[cl for cl in col_clusters[c] if abs(cl-py)<13]
            if cand: pts.append((c, min(cand, key=lambda cl: abs(cl-py))))
    if len(pts)<4: return None, None, len(pts)
    xs=np.array([p[0] for p in pts],float); ys=np.array([p[1] for p in pts],float)
    # robust: fit line, drop outliers >4px, refit
    for _ in range(2):
        coef=np.polyfit(xs,ys,1); r=ys-np.polyval(coef,xs)
        keep=np.abs(r)<4
        if keep.sum()>=4 and keep.sum()<len(xs): xs,ys=xs[keep],ys[keep]
        else: break
    coef=np.polyfit(xs,ys,1); r=ys-np.polyval(coef,xs)
    y_at=float(np.polyval(coef,tc))
    dens=float(np.polyval(B, y_at+535))
    return dens, float(np.sqrt(np.mean(r**2)))*abs(B[0]), len(pts)

final={t:{} for t in order}; resid={}
# pass 1: refine successful points
for t in order:
    for lx,d in sorted(raw[t].items()):
        dens,rms,n=refine(lx,t,d)
        if dens is not None: final[t][lx]=dens; resid[(t,lx)]=rms
# pass 2: recover missing grid points using interpolation of final neighbors, if curve separation at prediction >0.07 density
grid=[round(float(x),2) for x in np.arange(-3.40,0.401,0.05)]
recovered=[]
for target in grid:
    preds={}
    ok=True
    for t in order:
        xs=sorted(final[t])
        if target in final[t]: continue
        lo=[x for x in xs if x<target]; hi=[x for x in xs if x>target]
        if not lo or not hi or hi[0]-lo[-1]>0.16: ok=False; break
        preds[t]=np.interp(target,[lo[-1],hi[0]],[final[t][lo[-1]],final[t][hi[0]]])
    if not ok or not preds: continue
    # separation check among all 4 predicted/known at target
    allv={t:(final[t][target] if target in final[t] else preds[t]) for t in order}
    vals=sorted(allv.values())
    if min(np.diff(vals))<0.07: continue
    for t,p in preds.items():
        dens,rms,n=refine(target,t,float(p))
        if dens is not None and abs(dens-p)<0.05:
            final[t][target]=dens; resid[(t,target)]=rms; recovered.append((t,target))
print("recovered", recovered)
for t in order:
    d=final[t]; xs=sorted(d)
    bad=[(xs[i],round(d[xs[i]],3),round(d[xs[i+1]],3)) for i in range(len(xs)-1) if d[xs[i+1]]<d[xs[i]]-0.02]
    print(t,"n",len(d),"range",min(xs),max(xs),"nonmono",bad[:4])
anchors={-2.0:{12:1.03,10:0.82,8:0.68,6:0.47},-1.0:{12:1.85,10:1.55,8:1.27,6:1.03},0.0:{12:2.50,10:2.18,8:1.88,6:1.55}}
for t in order:
    for lx,exp in anchors.items():
        if lx in final[t]: print(f"t={t} logE={lx} refined={final[t][lx]:.3f} visual~{exp[t]} diff={final[t][lx]-exp[t]:+.3f} fitRMS(dens)={resid.get((t,lx),0):.4f}")
allrms=[v for v in resid.values() if v is not None]
print("fit RMS density: mean", round(float(np.mean(allrms)),4), "p95", round(float(np.percentile(allrms,95)),4))
json.dump({str(k):{str(x):y for x,y in v.items()} for k,v in final.items()}, open('/tmp/final.json','w'))
json.dump({f"{k[0]},{k[1]}":v for k,v in resid.items()}, open('/tmp/resid.json','w'))
