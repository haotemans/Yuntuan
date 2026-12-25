import { api } from '../api'
import { Fragment } from 'preact'
import { NButton, NImage } from '../controls'
import { onBeforeUnmount, onMounted, ref, screen, watch } from '../screen'
import './MemeImage.css'

export default screen(function MemeImage(props) {
  const container = ref<HTMLElement | null>(null)
  const src = ref('')
  const failed = ref(false)
  const loading = ref(false)
  let observer: IntersectionObserver | undefined
  let controller: AbortController | undefined
  let visible = false

  function release() {
    controller?.abort()
    if (src.value) URL.revokeObjectURL(src.value)
    src.value = ''
  }
  async function load() {
    release()
    const request = new AbortController()
    controller = request
    loading.value = true
    failed.value = false
    try {
      const { data } = await api.get(`/meme-file/${props.id}`, { responseType: 'blob', signal: request.signal })
      if (!request.signal.aborted) src.value = URL.createObjectURL(data)
    } catch {
      if (!request.signal.aborted) failed.value = true
    } finally {
      if (controller === request) loading.value = false
    }
  }
  function imageFailed() {
    release()
    failed.value = true
  }
  onMounted(() => {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        visible = true
        observer?.disconnect()
        load()
      }
    }, { rootMargin: '200px' })
    if (container.value) observer.observe(container.value)
  })
  watch(() => props.id, () => { release(); if (visible) load() })
  onBeforeUnmount(() => { observer?.disconnect(); release() })

  return () => (
    <div ref={node => { container.value = node }} class="meme-image">
      {(src.value && !failed.value) ? <NImage
        src={src.value}
        alt={props.alt}
        imgProps={{ style: 'width: 100%; height: 148px; object-fit: contain' }}
        onError={imageFailed}
       /> : <div class="image-placeholder">
        {(failed.value) ? <Fragment>
          <span>{"图片加载失败"}</span>
          <NButton size="tiny" secondary onClick={load}>{"重试图片"}</NButton>
        </Fragment> : <span>{loading.value ? '加载图片…' : '等待加载'}</span>}
      </div>}
    </div>
  )
})
