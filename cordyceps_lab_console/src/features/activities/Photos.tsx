import { useState } from 'react'
import { Camera, X } from 'lucide-react'
import type { PhotoInput } from '../../services/queue'

// Keep submitted images in the same atomic write (and retry) as their activity.
async function readPhoto(file: File): Promise<PhotoInput> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 ** 2) {
    throw new Error('Choose a JPEG, PNG or WebP image up to 20 MB.')
  }
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This device cannot prepare the image.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.88, 0.75, 0.55, 0.4]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality)
      if (dataUrl.length < 1_390_000) return { name: file.name.replace(/\.[^.]+$/, '').slice(0, 105) + '.jpg', dataUrl }
    }
    throw new Error('Image too large. Try a smaller copy.')
  } finally { image.close() }
}

export default function Photos({ photos, setPhotos, busy }: {photos: PhotoInput[]; setPhotos: (photos: PhotoInput[]) => void; busy: (value: boolean) => void}) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function add(files: File[]) {
    setLoading(true)
    busy(true)
    setError('')
    try {
      if (photos.length + files.length > 3) throw new Error('Attach up to three images.')
      const selected = [...photos]
      for (const file of files) selected.push(await readPhoto(file))
      setPhotos(selected)
    } catch (error) { setError(error instanceof Error ? error.message : 'Image could not be loaded.') }
    finally { busy(false); setLoading(false) }
  }
  return <div className="record-photos">
    <div className="row">
      <label className="photo-picker">
        <Camera size={17} /> {loading ? 'Preparing image…' : 'Attach photos'}
        <input aria-label="Attach photos" type="file" accept="image/jpeg,image/png,image/webp" disabled={loading || photos.length === 3}
          multiple onChange={e => { void add(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      </label>
      <small className="muted">Up to 3 photos · Saved as JPEG copies up to 1 MB each</small>
    </div>
    {photos.length > 0 && <div className="row">{photos.map(({name, dataUrl}, i) =>
      <button type="button" key={i} disabled={loading} aria-label={'Remove ' + name} onClick={() => setPhotos(photos.filter((_, index) => index !== i))}>
        <img alt={name} src={dataUrl} /><X size={16} />
      </button>)}</div>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>
}
