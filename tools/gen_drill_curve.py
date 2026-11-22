#!/usr/bin/env python3
"""Deterministically derive Tripwire's drill curve and both canary keys.

Pure Python, no dependencies. Everything comes from public phrases, so anyone can re-run
this and get the same numbers: nobody chose the keys, and nobody holds a private key for them.
(The drill curve is 40 bits on purpose: its key CAN be found in about a second. That is the drill.)
"""
import hashlib, json, math, random, sys
try:
    from Crypto.Hash import keccak as _k
    def keccak(b): return _k.new(digest_bits=256, data=b).digest()
except Exception:  # minimal fallback: pysha3-free keccak
    def keccak(b):
        RC=[0x1,0x8082,0x800000000000808A,0x8000000080008000,0x808B,0x80000001,0x8000000080008081,0x8000000000008009,0x8A,0x88,0x80008009,0x8000000A,0x8000808B,0x800000000000008B,0x8000000000008089,0x8000000000008003,0x8000000000008002,0x8000000000000080,0x800A,0x800000008000000A,0x8000000080008081,0x8000000000008080,0x80000001,0x8000000080008008]
        ROT=[[0,36,3,41,18],[1,44,10,45,2],[62,6,43,15,61],[28,55,25,21,56],[27,20,39,8,14]]
        M=(1<<64)-1
        rol=lambda x,n:((x<<n)|(x>>(64-n)))&M if n else x
        b=bytearray(b); b.append(1); b.extend(b'\0'*((-len(b))%136)); b[-1]|=0x80
        A=[[0]*5 for _ in range(5)]
        for o in range(0,len(b),136):
            for i in range(17):
                A[i%5][i//5]^=int.from_bytes(b[o+8*i:o+8*i+8],'little')
            for rc in RC:
                C=[A[x][0]^A[x][1]^A[x][2]^A[x][3]^A[x][4] for x in range(5)]
                D=[C[(x-1)%5]^rol(C[(x+1)%5],1) for x in range(5)]
                A=[[A[x][y]^D[x] for y in range(5)] for x in range(5)]
                B=[[0]*5 for _ in range(5)]
                for x in range(5):
                    for y in range(5):
                        B[y][(2*x+3*y)%5]=rol(A[x][y],ROT[x][y])
                A=[[B[x][y]^((~B[(x+1)%5][y])&B[(x+2)%5][y]) for y in range(5)] for x in range(5)]
                A[0][0]^=rc
        return b''.join(A[i%5][i//5].to_bytes(8,'little') for i in range(4))

def is_prime(n):
    if n<2: return False
    for q in (2,3,5,7,11,13,17,19,23,29,31,37):
        if n%q==0: return n==q
    d,s=n-1,0
    while d%2==0: d//=2; s+=1
    for a in (2,3,5,7,11,13,17,19,23,29,31,37):
        x=pow(a,d,n)
        if x in (1,n-1): continue
        for _ in range(s-1):
            x=x*x%n
            if x==n-1: break
        else: return False
    return True

def add(P,Q,a,p):
    if P is None: return Q
    if Q is None: return P
    if P[0]==Q[0]:
        if (P[1]+Q[1])%p==0: return None
        l=(3*P[0]*P[0]+a)*pow(2*P[1],-1,p)%p
    else:
        l=(Q[1]-P[1])*pow(Q[0]-P[0],-1,p)%p
    x=(l*l-P[0]-Q[0])%p
    return (x,(l*(P[0]-x)-P[1])%p)

def mul(k,P,a,p):
    if k<0: return mul(-k,(P[0],(-P[1])%p),a,p)
    R=None
    while k:
        if k&1: R=add(R,P,a,p)
        P=add(P,P,a,p); k>>=1
    return R

def sqrt_mod(n,p):
    n%=p
    if n==0: return 0
    if pow(n,(p-1)//2,p)!=1: return None
    if p%4==3: return pow(n,(p+1)//4,p)
    q,s=p-1,0
    while q%2==0: q//=2; s+=1
    z=2
    while pow(z,(p-1)//2,p)!=p-1: z+=1
    m,c,t,r=s,pow(z,q,p),pow(n,q,p),pow(n,(q+1)//2,p)
    while t!=1:
        i,t2=0,t
        while t2!=1: t2=t2*t2%p; i+=1
        b=pow(c,1<<(m-i-1),p); m,c=i,b*b%p; t,r=t*c%p,r*b%p
    return r

def h(tag,ctr): return int.from_bytes(keccak(tag.encode()+ctr.to_bytes(32,'big')),'big')

def point_from_phrase(phrase,a,b,p):
    """x = keccak256(phrase || uint256(ctr)) mod p for the first ctr that lands on the curve; y is the even root."""
    ctr=0
    while True:
        x=h(phrase,ctr)%p
        y=sqrt_mod((x*x*x+a*x+b)%p,p)
        if y is not None and y!=0:
            if y&1: y=p-y
            return ctr,x,y
        ctr+=1

def order_candidates(P,a,p):
    """All N in the Hasse interval with N*P = O (baby-step giant-step)."""
    w=2*math.isqrt(p)+2; lo=p+1-w
    m=math.isqrt(2*w)+1
    baby={}; R=None
    for j in range(m):
        baby.setdefault(R,j); R=add(R,P,a,p)
    T=mul(lo,P,a,p); step=mul(m,P,a,p); out=[]
    negstep=(step[0],(-step[1])%p) if step else None
    # want lo + i*m + j ≡ 0 → T + i*step = -(j P)
    for i in range(m+1):
        neg=None if T is None else (T[0],(-T[1])%p)
        if neg in baby: out.append(lo+i*m+baby[neg])
        T=add(T,step,a,p)
    return sorted(set(n for n in out if lo<=n<=p+1+w))

def curve_order(a,b,p,seed):
    rnd=random.Random(seed); cands=None
    for _ in range(6):
        while True:
            x=rnd.randrange(p); y=sqrt_mod((x**3+a*x+b)%p,p)
            if y: break
        c=set(order_candidates((x,y),a,p))
        cands=c if cands is None else cands&c
    return cands

def bsgs_dlog(G,Q,a,p,n):
    m=math.isqrt(n)+1; baby={}; R=None
    for j in range(m):
        baby[R]=j; R=add(R,G,a,p)
    f=mul(n-m,G,a,p); T=Q
    for i in range(m+1):
        if T in baby: return (i*m+baby[T])%n
        T=add(T,f,a,p)

SEED="Tripwire drill curve v1: a 40-bit curve that is meant to be broken"
KEY_DRILL="Tripwire canary key v1: drill-40. Nobody chose this key."
KEY_K1="Tripwire canary key v1: secp256k1. Nobody chose this key."

def main():
    c=0
    while True:  # first 40-bit prime field + curve of prime order derived from the seed
        p=(h(SEED+"|p",c)>>216)|(1<<39)|1
        a=h(SEED+"|a",c)%p; b=h(SEED+"|b",c)%p
        c+=1
        if not is_prime(p) or (4*a**3+27*b*b)%p==0: continue
        cands=curve_order(a,b,p,c)
        if len(cands)!=1: continue
        n=cands.pop()
        if is_prime(n) and n!=p: break
    gc,gx,gy=point_from_phrase(SEED+"|G",a,b,p)
    assert mul(n,(gx,gy),a,p) is None
    qc,qx,qy=point_from_phrase(KEY_DRILL,a,b,p)
    P1=2**256-2**32-977
    N1=0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
    kc,kx,ky=point_from_phrase(KEY_K1,0,7,P1)
    addr="0x"+keccak(kx.to_bytes(32,'big')+ky.to_bytes(32,'big'))[12:].hex()
    out={"drill":{"seed":SEED,"curveCounter":c-1,"p":str(p),"a":str(a),"b":str(b),"n":str(n),"gx":str(gx),"gy":str(gy),
                  "phrase":KEY_DRILL,"counter":qc,"qx":str(qx),"qy":str(qy)},
         "secp256k1":{"phrase":KEY_K1,"counter":kc,"qx":hex(kx),"qy":hex(ky),"address":addr}}
    if "--break" in sys.argv:
        d=bsgs_dlog((gx,gy),(qx,qy),a,p,n); assert mul(d,(gx,gy),a,p)==(qx,qy)
        out["drill"]["brokenPrivateKey"]=str(d)
    print(json.dumps(out,indent=2))
if __name__=="__main__": main()
