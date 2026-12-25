"use client"

import { useCallback, useRef, useState } from "react"
import { notifications } from "@mantine/notifications"

import { sendListingPhoto } from "@/lib/listing-photo"

const MAX_IMAGES = 12

export function useMarketplaceImageUpload(initialImages: string[] = []) {
  const [images, setImages] = useState<string[]>(initialImages.slice(0, MAX_IMAGES))
  const [uploadingImages, setUploadingImages] = useState(false)

  const busy = useRef(false)
  const [photoProgress, setPhotoProgress] = useState("")
  const [photoError, setPhotoError] = useState("")
  const [pickerKey, setPickerKey] = useState(0)

  const replaceImages = useCallback((nextImages: string[]) => {
    setImages(Array.from(new Set(nextImages.filter((image) => typeof image === "string" && image.length > 0))).slice(0, MAX_IMAGES))
  }, [])

  const removeImage = useCallback((index: number) => {
    setImages((current) => current.filter((_, currentIndex) => currentIndex !== index))
  }, [])

  const uploadPhotos = useCallback(async (files: File[] | null) => {
    const selected = Array.isArray(files) ? files : []
    if (selected.length === 0) return

    const freeSlots = Math.max(0, MAX_IMAGES - images.length)
    if (freeSlots === 0) {
      notifications.show({ title: "Лимит фотографий", message: `В объявление можно добавить до ${MAX_IMAGES} фотографий.`, color: "orange" })
      return
    }

    if (busy.current) return
    busy.current = true
    setUploadingImages(true)
    setPhotoError("")
    try {
      const batch = selected.slice(0, freeSlots)
      const failed: number[] = []
      let reason = ""
      for (const [index, file] of batch.entries()) {
        setPhotoProgress(`Загрузка фото ${index + 1} из ${batch.length}…`)
        try {
          const url = await sendListingPhoto(file)
          setImages(current => Array.from(new Set([...current, url])).slice(0, MAX_IMAGES))
        } catch (error) {
          failed.push(index + 1)
          reason ||= error instanceof Error ? error.message : "Выберите снимок повторно."
        }
      }
      const overflow = selected.length > freeSlots ? `Взяли первые ${freeSlots} из ${selected.length}. Максимум 12 фото.` : ""
      setPhotoError([failed.length ? `Не загружены фото № ${failed.join(", ")}. ${reason}` : "", overflow].filter(Boolean).join(" "))
    } finally {
      busy.current = false
      setPickerKey(key => key + 1)
      setPhotoProgress("")
      setUploadingImages(false)
    }
  }, [images.length])

  return { images, pickerKey, photoProgress, photoError, uploadingImages, uploadPhotos, removeImage, replaceImages }
}
