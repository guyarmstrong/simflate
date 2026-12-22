import struct, zlib
def read_png(path):
    b=open(path,'rb').read(); i=8; idat=b''
    while i<len(b):
        n,t=struct.unpack('>I4s',b[i:i+8]); d=b[i+8:i+8+n]; i+=12+n
        if t==b'IHDR': W,H,bd,ct,_,_,il=struct.unpack('>IIBBBBB',d)
        elif t==b'IDAT': idat+=d
    assert bd==8 and il==0, (bd,il)
    ch={2:3,6:4,0:1,4:2}[ct]; raw=zlib.decompress(idat); s=W*ch
    out=bytearray(H*s); prev=bytearray(s); o=0
    for y in range(H):
        f=raw[o]; line=bytearray(raw[o+1:o+1+s]); o+=1+s
        for x in range(s):
            a=line[x-ch] if x>=ch else 0; c=prev[x-ch] if x>=ch else 0; up=prev[x]
            if f==1: line[x]=(line[x]+a)&255
            elif f==2: line[x]=(line[x]+up)&255
            elif f==3: line[x]=(line[x]+((a+up)>>1))&255
            elif f==4:
                pa=abs(up-c); pb=abs(a-c); pc=abs(a+up-2*c)
                pr=a if pa<=pb and pa<=pc else (up if pb<=pc else c)
                line[x]=(line[x]+pr)&255
        out[y*s:(y+1)*s]=line; prev=line
    return W,H,ch,out
