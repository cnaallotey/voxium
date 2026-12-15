package tech.clientra.voxium;

import com.intellij.openapi.editor.RangeMarker;
import tech.clientra.voxium.engine.Finding;

/** A finding in an open document, at a place that moves with the edits made since the check. */
record Placed(Finding finding, RangeMarker marker) {}
