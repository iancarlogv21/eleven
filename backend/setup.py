from app.voice import download, ready

if not ready():
    print("Downloading the voice files, about 340 MB. This happens once.")
    download()
print("Voices are ready.")
