package com.htmake.readerpro.res

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

/**
 * English is the default locale and Simplified Chinese the translation. A key
 * present in only one of them silently falls back (or crashes on a missing
 * format argument), so both files must carry the same keys and placeholders.
 */
class StringResourcesTest {
    private val res: File = listOf(File("src/main/res"), File("app/src/main/res")).first { it.isDirectory }

    private fun load(dir: String): Map<String, String> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(res, "$dir/strings.xml"))
        val nodes = doc.getElementsByTagName("string")
        return (0 until nodes.length).associate { index ->
            val element = nodes.item(index) as Element
            element.getAttribute("name") to element.textContent
        }
    }

    private fun placeholders(value: String): List<String> = Regex("""%\d+\$[sd]""").findAll(value).map { it.value }.sorted().toList()

    @Test fun defaultAndChineseResourcesHaveTheSameKeysAndPlaceholders() {
        val english = load("values")
        val chinese = load("values-zh-rCN")
        assertEquals(english.keys.sorted(), chinese.keys.sorted())
        for ((key, value) in english) assertEquals(key, placeholders(value), placeholders(chinese.getValue(key)))
    }

    @Test fun shortcutsStayLocalizedAndAppNameStaysReader() {
        val english = load("values")
        val chinese = load("values-zh-rCN")
        assertEquals("reader", english["app_name"])
        assertEquals(listOf("Videos", "Music", "Audiobooks"), listOf("shortcut_video", "shortcut_music", "shortcut_audiobook").map { english[it] })
        assertEquals(listOf("影视", "音乐", "有声书"), listOf("shortcut_video", "shortcut_music", "shortcut_audiobook").map { chinese[it] })
        assertTrue(english.values.none { value -> value.any { it in '一'..'鿿' } })
    }
}
