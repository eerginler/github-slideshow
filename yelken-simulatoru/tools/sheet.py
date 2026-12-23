import sys
from PIL import Image
out,cols,*fs=sys.argv[1:]; cols=int(cols); w,h=800,450
o=Image.new('RGB',(w*cols,h*((len(fs)+cols-1)//cols)))
for i,f in enumerate(fs): o.paste(Image.open(f).convert('RGB').resize((w,h),Image.LANCZOS),((i%cols)*w,(i//cols)*h))
o.save(out)
