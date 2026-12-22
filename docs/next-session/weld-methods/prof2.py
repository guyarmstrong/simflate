import struct, math, sys
d=sys.argv[1]
b=open(d+'/frames/00000.bin','rb').read()
f=struct.unpack('<%df'%(len(b)//4),b)
v=[f[i:i+3] for i in range(0,len(f),3)]
xs=[p[0] for p in v]; ys=[p[1] for p in v]
print('bounds',min(xs),max(xs),min(ys),max(ys))
# corners: find extreme points
G=(sum(xs)/len(xs),sum(ys)/len(ys))
C=max(v,key=lambda p:(p[0]-G[0])*1+(p[1]-G[1])*-0.6)
print('tip',C[:2])
def prof(C,U,step=2,top=70):
    ul=math.hypot(*U);U=(U[0]/ul,U[1]/ul);N=(U[1],-U[0])
    if (G[0]-C[0])*N[0]+(G[1]-C[1])*N[1]>0:N=(-N[0],-N[1])
    bins={}
    for p in v:
        dx,dy=p[0]-C[0],p[1]-C[1];s=dx*U[0]+dy*U[1];n=dx*N[0]+dy*N[1]
        if 0<=s<top and abs(n)<20:
            k=int(s//step);bins[k]=max(bins.get(k,-1e9),n)
    out=[];m=None
    for k in range(top//step):
        out.append(round(bins.get(k,float('nan')),2))
    return out
# edges from tip toward the other two corners
others=sorted(v,key=lambda p:-math.hypot(p[0]-C[0],p[1]-C[1]))
A=max(v,key=lambda p:(p[1]-G[1]))   # top-most
B=min(v,key=lambda p:(p[0]-G[0])+0.6*(p[1]-G[1]))
for T in (A,B):
    print(prof(C,(T[0]-C[0],T[1]-C[1])))
