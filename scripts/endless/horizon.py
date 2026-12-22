"""Find an equirect's horizon: the row where sky (blue) turns to ground, per column average."""
import sys
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from png import read_png
W, H, ch, px = read_png(sys.argv[1])
def row(y):
    r=g=b=0
    for x in range(0, W, 4):
        i=(y*W+x)*ch; r+=px[i]; g+=px[i+1]; b+=px[i+2]
    n=len(range(0,W,4)); return r/n,g/n,b/n
for y in range(int(H*0.42), int(H*0.58), 3):
    r,g,b=row(y); print(y, round(y/H,3), int(r),int(g),int(b))
P=lambda x,y,c: px[(y*W+x)*ch+c]
print('W,H',W,H,'edge diff', round(sum(abs(P(0,y,c)-P(W-1,y,c)) for y in range(H) for c in range(3))/(H*3),2))
