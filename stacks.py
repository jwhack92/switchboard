# Prints the call stack of every thread of a process: module + nearest export. Reads only.
import ctypes as C, sys
from ctypes import wintypes as W
pid=int(sys.argv[1])
k=C.WinDLL('kernel32',use_last_error=True); d=C.WinDLL('dbghelp',use_last_error=True)
k.OpenProcess.restype=W.HANDLE; k.OpenThread.restype=W.HANDLE; k.CreateToolhelp32Snapshot.restype=W.HANDLE
for f in (k.CloseHandle,k.SuspendThread,k.ResumeThread): f.argtypes=[W.HANDLE]
proc=k.OpenProcess(0x0410,False,pid)
if not proc: sys.exit('open failed %d'%C.get_last_error())
class TE(C.Structure): _fields_=[('dwSize',W.DWORD),('u',W.DWORD),('tid',W.DWORD),('owner',W.DWORD),('a',W.LONG),('b',W.LONG),('c',W.DWORD)]
class ADDR(C.Structure): _fields_=[('Offset',C.c_ulonglong),('Segment',W.WORD),('Mode',C.c_int)]
class SF(C.Structure): _fields_=[('pc',ADDR),('ret',ADDR),('frame',ADDR),('stack',ADDR),('bstore',ADDR),('ft',C.c_void_p),('params',C.c_ulonglong*4),('far',W.BOOL),('virt',W.BOOL),('res',C.c_ulonglong*3),('kd',C.c_ubyte*512)]
class SYM(C.Structure): _fields_=[('SizeOfStruct',W.ULONG),('TypeIndex',W.ULONG),('r',C.c_ulonglong*2),('Index',W.ULONG),('Size',W.ULONG),('ModBase',C.c_ulonglong),('Flags',W.ULONG),('Value',C.c_ulonglong),('Address',C.c_ulonglong),('Register',W.ULONG),('Scope',W.ULONG),('Tag',W.ULONG),('NameLen',W.ULONG),('MaxNameLen',W.ULONG),('Name',C.c_char*512)]
d.SymSetOptions(0x2|0x4|0x1000) # undecorate, deferred, no prompts... 
d.SymInitializeW.argtypes=[W.HANDLE,W.LPCWSTR,W.BOOL]
if not d.SymInitializeW(proc,None,True): sys.exit('sym %d'%C.get_last_error())
d.SymFunctionTableAccess64.restype=C.c_void_p; d.SymFunctionTableAccess64.argtypes=[W.HANDLE,C.c_ulonglong]
d.SymGetModuleBase64.restype=C.c_ulonglong; d.SymGetModuleBase64.argtypes=[W.HANDLE,C.c_ulonglong]
d.StackWalk64.argtypes=[W.DWORD,W.HANDLE,W.HANDLE,C.c_void_p,C.c_void_p,C.c_void_p,C.c_void_p,C.c_void_p,C.c_void_p]
d.SymFromAddr.argtypes=[W.HANDLE,C.c_ulonglong,C.c_void_p,C.c_void_p]
ps=C.WinDLL('psapi'); ps.GetMappedFileNameW.argtypes=[W.HANDLE,C.c_void_p,W.LPWSTR,W.DWORD]
def where(a):
    b=d.SymGetModuleBase64(proc,a); buf=C.create_unicode_buffer(600)
    ps.GetMappedFileNameW(proc,C.c_void_p(a),buf,600); m=buf.value.split('\\')[-1] or '?'
    s=SYM(); s.SizeOfStruct=88; s.MaxNameLen=500; disp=C.c_ulonglong()
    n=''
    if d.SymFromAddr(proc,a,C.byref(disp),C.byref(s)): n=' %s+0x%x'%(s.Name.decode(errors='replace'),disp.value)
    return '%s+0x%x%s'%(m,a-b if b else a,n)
snap=k.CreateToolhelp32Snapshot(4,0); te=TE(); te.dwSize=C.sizeof(TE); tids=[]
ok=k.Thread32First(W.HANDLE(snap),C.byref(te))
while ok:
    if te.owner==pid: tids.append(te.tid)
    ok=k.Thread32Next(W.HANDLE(snap),C.byref(te))
k.GetThreadContext.argtypes=[W.HANDLE,C.c_void_p]
gd=k.GetThreadDescription; gd.argtypes=[W.HANDLE,C.POINTER(W.LPWSTR)]
fta=C.cast(d.SymFunctionTableAccess64,C.c_void_p); gmb=C.cast(d.SymGetModuleBase64,C.c_void_p)
for tid in tids:
    h=k.OpenThread(0x0002|0x0008|0x0040,False,tid)
    if not h: print('thread',tid,'not opened'); continue
    name=W.LPWSTR(); gd(h,C.byref(name))
    raw=C.create_string_buffer(1232+16); base=(C.addressof(raw)+15)&~15
    k.SuspendThread(h)
    frames=[]
    try:
        C.c_uint32.from_address(base+0x30).value=0x10000F
        if k.GetThreadContext(h,base):
            q=lambda o:C.c_ulonglong.from_address(base+o).value
            sf=SF(); sf.pc.Offset=q(0xF8); sf.pc.Mode=3; sf.frame.Offset=q(0xA0); sf.frame.Mode=3; sf.stack.Offset=q(0x98); sf.stack.Mode=3
            for _ in range(45):
                if not d.StackWalk64(0x8664,proc,h,C.byref(sf),base,None,fta,gmb,None) or not sf.pc.Offset: break
                frames.append(sf.pc.Offset)
    finally: k.ResumeThread(h)
    print('\n== thread',tid,name.value or '')
    for a in frames: print('   ',where(a))
