<script setup lang="ts">
import jsQR from 'jsqr'
import { onMounted, onUnmounted, ref } from 'vue'

/**
 * Scans a QR code with the device's camera. Emits everything the code says, as is: send that to
 * POST /v1/vessels/search/qr without parsing it, since Crystal reads monitor and box codes in several formats.
 *
 * Browsers only allow the camera on https:// pages and on localhost.
 */
const emit = defineEmits<{
    (event: 'scanned', text: string): void
}>()

const video = ref<HTMLVideoElement>()
const error = ref<string>()
let stream: MediaStream | undefined
let frame: number | undefined
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d', { willReadFrequently: true })

onMounted(async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        error.value = 'This browser can\'t use the camera here. Open the page over https:// or on localhost.'
        return
    }
    try {
        // The back camera on phones
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    } catch (e) {
        error.value = e instanceof DOMException && e.name === 'NotAllowedError'
            ? 'Camera access was blocked. Allow it in the browser\'s site settings, or paste the code\'s text below.'
            : `Couldn't start the camera: ${e instanceof Error ? e.message : String(e)}`
        return
    }
    if (!video.value) return stop()
    video.value.srcObject = stream
    await video.value.play()
    frame = requestAnimationFrame(scan)
})

onUnmounted(stop)

function scan() {
    const v = video.value
    if (v && context && v.readyState === v.HAVE_ENOUGH_DATA) {
        canvas.width = v.videoWidth
        canvas.height = v.videoHeight
        context.drawImage(v, 0, 0, canvas.width, canvas.height)
        const image = context.getImageData(0, 0, canvas.width, canvas.height)
        const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
        if (code && code.data !== '') {
            stop()
            emit('scanned', code.data)
            return
        }
    }
    frame = requestAnimationFrame(scan)
}

function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    stream?.getTracks().forEach(track => track.stop())
    stream = undefined
}
</script>

<template>
  <p v-if="error" class="banner banner-warning">{{ error }}</p>
  <div v-else class="scanner">
    <video ref="video" muted playsinline />
    <p class="muted delivery-meta">Point the camera at the QR code on the monitor, or on the box it came in.</p>
  </div>
</template>
